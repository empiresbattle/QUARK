// Прогон Blueprint-скриптов deployQuarkV2 и admin в песочнице с «подставным» NetworkProvider
// и заранее заданными ответами в диалогах.
import { Blockchain, SandboxContract, TreasuryContract } from '@ton/sandbox';
import { Address, Cell, Contract, toNano } from '@ton/core';
import { compile } from '@ton/blueprint';
import { run as deployRun } from '../scripts/deployQuarkV2';
import { run as adminRun } from '../scripts/admin';
import { QuarkMinter, buildOnchainContent, JettonMetadata } from '../wrappers/QuarkMinter';
import { QuarkWallet } from '../wrappers/QuarkWallet';
import metadata from '../metadata/quark-v2.json';

jest.setTimeout(60_000);

function fakeProvider(blockchain: Blockchain, who: SandboxContract<TreasuryContract>, answers: any[]) {
    const q = [...answers];
    const next = () => {
        if (!q.length) throw new Error('нет ответа для диалога');
        return q.shift();
    };
    const log: string[] = [];
    const ui = {
        write: (s: string) => log.push(s),
        prompt: async () => next(),
        input: async () => next(),
        inputAddress: async (_m: string, fallback?: Address) => next() ?? fallback,
        choose: async (_m: string, choices: any[]) => {
            const a = next();
            if (!choices.includes(a)) throw new Error(`нет варианта ${a}`);
            return a;
        },
        setActionPrompt: () => {},
        clearActionPrompt: () => {},
    };
    // В песочнице сообщение, отправленное через getSender().send(), только ставится в очередь;
    // treasury.send() обрабатывает его сразу — как реальная сеть для скрипта.
    const sender = { address: who.address, send: async (args: any) => { await who.send(args); } };
    return {
        log,
        provider: {
            ui: () => ui,
            network: () => 'custom',
            sender: () => sender,
            open: <T extends Contract>(c: T) => blockchain.openContract(c),
            isContractDeployed: async (a: Address) => (await blockchain.getContract(a)).accountState?.type === 'active',
            waitForDeploy: async () => {},
            waitForLastTransaction: async () => {},
        } as any,
    };
}

describe('Скрипты Blueprint', () => {
    let blockchain: Blockchain;
    let deployer: SandboxContract<TreasuryContract>;
    let minterAddr: Address;

    beforeEach(async () => {
        blockchain = await Blockchain.create();
        deployer = await blockchain.treasury('deployer');
        const { provider } = fakeProvider(blockchain, deployer, [undefined /* admin = отправитель */, '' /* потолок по умолчанию */, true /* деплоить */]);
        await deployRun(provider);
        const expected = QuarkMinter.createFromConfig(
            {
                admin: deployer.address,
                content: buildOnchainContent(metadata as JettonMetadata),
                walletCode: await compile('QuarkWallet'),
                maxSupply: toNano('21000000'),
            },
            await compile('QuarkMinter'),
        );
        minterAddr = expected.address;
    });

    it('deployQuarkV2: мастер развёрнут, admin = кошелёк-отправитель, потолок 21 000 000, метаданные из metadata/quark-v2.json', async () => {
        const m = blockchain.openContract(QuarkMinter.createFromAddress(minterAddr));
        const st = await m.getMinterState();
        expect(st.admin!.equals(deployer.address)).toBe(true);
        expect(st.maxSupply).toBe(toNano('21000000'));
        expect(st.totalSupply).toBe(0n);
        const jd = await m.getJettonData();
        expect(jd.mintable).toBe(true);
        expect(jd.content.hash().equals(buildOnchainContent(metadata as JettonMetadata).hash())).toBe(true);
    });

    it('admin: блокировка адреса, у которого ещё нет кошелька токена (status 3), отправляется и применяется', async () => {
        const holder = (await blockchain.treasury('holder-without-jetton-wallet')).address;
        const m = blockchain.openContract(QuarkMinter.createFromAddress(minterAddr));
        const walletAddr = await m.getWalletAddress(holder);
        expect((await blockchain.getContract(walletAddr)).accountState?.type).not.toBe('active');
        const { provider } = fakeProvider(blockchain, deployer, [minterAddr, 'lock', holder, 3, 'send']);
        await adminRun(provider, []);
        const w = blockchain.openContract(QuarkWallet.createFromAddress(walletAddr));
        expect(await w.getStatus()).toBe(3);
    });

    it('admin: режим «только показать» ничего не отправляет и выводит payload', async () => {
        const { provider, log } = fakeProvider(blockchain, deployer, [minterAddr, 'close_mint', true, 'print']);
        await adminRun(provider, []);
        const m = blockchain.openContract(QuarkMinter.createFromAddress(minterAddr));
        expect((await m.getMinterState()).mintClosed).toBe(false);
        const payloadLine = log.join('\n').match(/payload \(base64\): (\S+)/);
        expect(payloadLine).not.toBeNull();
        const body = Cell.fromBase64(payloadLine![1]).beginParse();
        expect(body.loadUint(32)).toBe(0x6ab49706);
    });

    it('admin: смена администратора в два шага (change_admin, затем claim_admin с нового адреса)', async () => {
        const multisig = await blockchain.treasury('multisig');
        await adminRun(fakeProvider(blockchain, deployer, [minterAddr, 'change_admin', multisig.address, 'send']).provider, []);
        await adminRun(fakeProvider(blockchain, multisig, [minterAddr, 'claim_admin', 'send']).provider, []);
        const m = blockchain.openContract(QuarkMinter.createFromAddress(minterAddr));
        expect((await m.getMinterState()).admin!.equals(multisig.address)).toBe(true);
    });

    it('admin: close_mint с подтверждением закрывает выпуск', async () => {
        await adminRun(fakeProvider(blockchain, deployer, [minterAddr, 'close_mint', true, 'send']).provider, []);
        const m = blockchain.openContract(QuarkMinter.createFromAddress(minterAddr));
        expect((await m.getJettonData()).mintable).toBe(false);
    });
});
