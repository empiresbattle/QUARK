import { Blockchain, SandboxContract, TreasuryContract, BlockchainTransaction } from '@ton/sandbox';
import { Address, beginCell, Cell, fromNano, toNano } from '@ton/core';
import { compile } from '@ton/blueprint';
import '@ton/test-utils';
import { QuarkMinter, Op, Errors, WalletStatus, buildOnchainContent } from '../wrappers/QuarkMinter';
import { QuarkWallet } from '../wrappers/QuarkWallet';

const QRK = (n: string | number) => toNano(String(n)); // 9 decimals — как TON

describe('QUARK v2', () => {
    let minterCode: Cell;
    let walletCode: Cell;

    beforeAll(async () => {
        minterCode = await compile('QuarkMinter');
        walletCode = await compile('QuarkWallet');
    });

    let blockchain: Blockchain;
    let admin: SandboxContract<TreasuryContract>;
    let alice: SandboxContract<TreasuryContract>;
    let bob: SandboxContract<TreasuryContract>;
    let attacker: SandboxContract<TreasuryContract>;
    let minter: SandboxContract<QuarkMinter>;

    const content = buildOnchainContent({
        name: 'QUARK',
        symbol: 'QRK',
        decimals: '9',
        image: 'https://example.com/quark.png',
        description: 'test',
    });

    const walletOf = async (owner: Address) =>
        blockchain.openContract(QuarkWallet.createFromAddress(await minter.getWalletAddress(owner)));

    async function deploy(maxSupply = 0n) {
        minter = blockchain.openContract(
            QuarkMinter.createFromConfig({ admin: admin.address, content, walletCode, maxSupply }, minterCode),
        );
        const r = await minter.sendDeploy(admin.getSender(), toNano('0.1'));
        expect(r.transactions).toHaveTransaction({ from: admin.address, to: minter.address, deploy: true, success: true });
    }

    async function mint(to: Address, amount: bigint) {
        const r = await minter.sendMint(admin.getSender(), to, amount);
        expect(r.transactions).toHaveTransaction({ from: minter.address, to: (await walletOf(to)).address, success: true });
        return r;
    }

    beforeEach(async () => {
        blockchain = await Blockchain.create();
        admin = await blockchain.treasury('admin');
        alice = await blockchain.treasury('alice');
        bob = await blockchain.treasury('bob');
        attacker = await blockchain.treasury('attacker');
        await deploy();
    });

    // ------------------------------------------------------------------ базовое поведение

    it('деплой: данные токена, admin, mintable', async () => {
        const d = await minter.getJettonData();
        expect(d.totalSupply).toBe(0n);
        expect(d.mintable).toBe(true);
        expect(d.admin!.equals(admin.address)).toBe(true);
        expect(d.content.hash().equals(content.hash())).toBe(true);
        expect(d.walletCode.hash().equals(walletCode.hash())).toBe(true);
        const s = await minter.getMinterState();
        expect(s.maxSupply).toBe(0n);
        expect(s.mintClosed).toBe(false);
        expect(s.nextAdmin).toBeNull();
    });

    it('mint: админ выпускает, излишек TON возвращается, total_supply растёт', async () => {
        const r = await mint(alice.address, QRK(1000));
        const aw = await walletOf(alice.address);
        expect(await aw.getJettonBalance()).toBe(QRK(1000));
        expect(await minter.getTotalSupply()).toBe(QRK(1000));
        expect(r.transactions).toHaveTransaction({ from: aw.address, to: admin.address, op: Op.excesses });
        const wd = await aw.getWalletData();
        expect(wd.owner.equals(alice.address)).toBe(true);
        expect(wd.master.equals(minter.address)).toBe(true);
    });

    it('mint: не админ — отказ (73)', async () => {
        const r = await minter.sendMint(attacker.getSender(), attacker.address, QRK(1));
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        expect(await minter.getTotalSupply()).toBe(0n);
    });

    it('mint: master_msg не internal_transfer — отказ (78)', async () => {
        const bad = beginCell()
            .storeUint(Op.mint, 32).storeUint(0, 64).storeAddress(alice.address).storeCoins(toNano('0.05'))
            .storeRef(beginCell().storeUint(Op.set_status, 32).storeUint(0, 64).storeUint(3, 4).storeAddress(null).endCell())
            .endCell();
        const r = await admin.send({ to: minter.address, value: toNano('0.1'), body: bad });
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.invalid_mint_payload });
    });

    it('mint: если выпуск вернулся bounce, total_supply откатывается', async () => {
        // internal_transfer без адресов — кошелёк упадёт при разборе, сообщение вернётся на мастер
        const brokenTransfer = beginCell().storeUint(Op.internal_transfer, 32).storeUint(0, 64).storeCoins(QRK(500)).endCell();
        const body = beginCell()
            .storeUint(Op.mint, 32).storeUint(0, 64).storeAddress(alice.address).storeCoins(toNano('0.05'))
            .storeRef(brokenTransfer).endCell();
        const r = await admin.send({ to: minter.address, value: toNano('0.1'), body });
        const aw = await walletOf(alice.address);
        expect(r.transactions).toHaveTransaction({ from: minter.address, to: aw.address, success: false });
        expect(r.transactions).toHaveTransaction({ from: aw.address, to: minter.address, inMessageBounced: true });
        expect(await minter.getTotalSupply()).toBe(0n);
    });

    it('max_supply: выпуск сверх потолка — отказ (77)', async () => {
        await deploy(QRK(21_000_000));
        await mint(alice.address, QRK(20_000_000));
        const r = await minter.sendMint(admin.getSender(), bob.address, QRK(1_000_001));
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.max_supply_exceeded });
        await mint(bob.address, QRK(1_000_000)); // ровно до потолка — можно
        expect(await minter.getTotalSupply()).toBe(QRK(21_000_000));
    });

    it('close_mint: выпуск закрыт навсегда, mintable=false', async () => {
        await mint(alice.address, QRK(10));
        const r1 = await minter.sendCloseMint(attacker.getSender());
        expect(r1.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        await minter.sendCloseMint(admin.getSender());
        expect((await minter.getJettonData()).mintable).toBe(false);
        const r2 = await minter.sendMint(admin.getSender(), alice.address, QRK(1));
        expect(r2.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.mint_closed });
        expect(await minter.getTotalSupply()).toBe(QRK(10));
    });

    it('перевод TEP-74 с уведомлением и возвратом излишка', async () => {
        await mint(alice.address, QRK(100));
        const aw = await walletOf(alice.address);
        const bw = await walletOf(bob.address);
        const r = await aw.sendTransfer(alice.getSender(), toNano('0.1'), QRK(30), bob.address, alice.address, toNano('0.01'));
        expect(r.transactions).toHaveTransaction({ from: bw.address, to: bob.address, op: Op.transfer_notification });
        expect(r.transactions).toHaveTransaction({ from: bw.address, to: alice.address, op: Op.excesses });
        expect(await aw.getJettonBalance()).toBe(QRK(70));
        expect(await bw.getJettonBalance()).toBe(QRK(30));
    });

    it('перевод: чужой кошелёк — отказ (705); больше баланса — отказ (706)', async () => {
        await mint(alice.address, QRK(100));
        const aw = await walletOf(alice.address);
        let r = await aw.sendTransfer(attacker.getSender(), toNano('0.1'), QRK(1), attacker.address, attacker.address);
        expect(r.transactions).toHaveTransaction({ to: aw.address, success: false, exitCode: Errors.not_owner });
        r = await aw.sendTransfer(alice.getSender(), toNano('0.1'), QRK(101), bob.address, alice.address);
        expect(r.transactions).toHaveTransaction({ to: aw.address, success: false, exitCode: Errors.balance_error });
    });

    it('сжигание владельцем уменьшает total_supply', async () => {
        await mint(alice.address, QRK(100));
        const aw = await walletOf(alice.address);
        const r = await aw.sendBurn(alice.getSender(), toNano('0.1'), QRK(40), alice.address);
        expect(r.transactions).toHaveTransaction({ from: aw.address, to: minter.address, op: Op.burn_notification, success: true });
        expect(await aw.getJettonBalance()).toBe(QRK(60));
        expect(await minter.getTotalSupply()).toBe(QRK(60));
    });

    it('discovery (TEP-89): provide_wallet_address', async () => {
        const r = await minter.sendDiscovery(alice.getSender(), bob.address, true);
        const expected = await minter.getWalletAddress(bob.address);
        const tx = r.transactions.find((t) => t.inMessage?.info.src?.toString() === minter.address.toString());
        expect(tx).toBeDefined();
        const body = tx!.inMessage!.body.beginParse();
        expect(body.loadUint(32)).toBe(Op.take_wallet_address);
        body.loadUint(64);
        expect(body.loadAddress().equals(expected)).toBe(true);
    });

    // ------------------------------------------------------------------ блокировки

    it('lock_wallet 1 (исходящие): владелец не может переводить и сжигать, получать может', async () => {
        await mint(attacker.address, QRK(1000));
        await mint(alice.address, QRK(10));
        const xw = await walletOf(attacker.address);
        const aw = await walletOf(alice.address);

        const lr = await minter.sendLockWallet(admin.getSender(), attacker.address, WalletStatus.outgoingLocked);
        expect(lr.transactions).toHaveTransaction({ from: minter.address, to: xw.address, op: Op.set_status, success: true });
        expect(lr.transactions).toHaveTransaction({ from: xw.address, to: admin.address, op: Op.excesses });
        expect(await xw.getStatus()).toBe(1);

        let r = await xw.sendTransfer(attacker.getSender(), toNano('0.1'), QRK(1), bob.address, attacker.address);
        expect(r.transactions).toHaveTransaction({ to: xw.address, success: false, exitCode: Errors.outgoing_locked });
        r = await xw.sendBurn(attacker.getSender(), toNano('0.1'), QRK(1), attacker.address);
        expect(r.transactions).toHaveTransaction({ to: xw.address, success: false, exitCode: Errors.outgoing_locked });
        expect(await xw.getJettonBalance()).toBe(QRK(1000));

        // входящие при статусе 1 проходят
        await aw.sendTransfer(alice.getSender(), toNano('0.1'), QRK(5), attacker.address, alice.address);
        expect(await xw.getJettonBalance()).toBe(QRK(1005));
    });

    it('lock_wallet 2 (входящие): перевод отклоняется и возвращается отправителю; mint проходит', async () => {
        await mint(alice.address, QRK(100));
        await mint(attacker.address, QRK(1));
        const aw = await walletOf(alice.address);
        const xw = await walletOf(attacker.address);
        await minter.sendLockWallet(admin.getSender(), attacker.address, WalletStatus.incomingLocked);
        expect(await xw.getStatus()).toBe(2);

        const r = await aw.sendTransfer(alice.getSender(), toNano('0.1'), QRK(50), attacker.address, alice.address);
        expect(r.transactions).toHaveTransaction({ from: aw.address, to: xw.address, success: false, exitCode: Errors.incoming_locked });
        expect(r.transactions).toHaveTransaction({ from: xw.address, to: aw.address, inMessageBounced: true });
        expect(await aw.getJettonBalance()).toBe(QRK(100)); // баланс отправителя восстановлен
        expect(await xw.getJettonBalance()).toBe(QRK(1));

        // исходящие при статусе 2 работают
        await xw.sendTransfer(attacker.getSender(), toNano('0.1'), QRK(1), bob.address, attacker.address);
        expect(await xw.getJettonBalance()).toBe(0n);

        // выпуск от мастера проходит
        await mint(attacker.address, QRK(3));
        expect(await xw.getJettonBalance()).toBe(QRK(3));
    });

    it('lock_wallet 3 (полная) и разблокировка 0', async () => {
        await mint(attacker.address, QRK(10));
        await mint(alice.address, QRK(10));
        const xw = await walletOf(attacker.address);
        const aw = await walletOf(alice.address);
        await minter.sendLockWallet(admin.getSender(), attacker.address, WalletStatus.fullyLocked);
        let r = await xw.sendTransfer(attacker.getSender(), toNano('0.1'), QRK(1), bob.address, attacker.address);
        expect(r.transactions).toHaveTransaction({ to: xw.address, success: false, exitCode: Errors.outgoing_locked });
        r = await aw.sendTransfer(alice.getSender(), toNano('0.1'), QRK(1), attacker.address, alice.address);
        expect(r.transactions).toHaveTransaction({ to: xw.address, success: false, exitCode: Errors.incoming_locked });

        await minter.sendLockWallet(admin.getSender(), attacker.address, WalletStatus.unlocked);
        expect(await xw.getStatus()).toBe(0);
        await xw.sendTransfer(attacker.getSender(), toNano('0.1'), QRK(4), bob.address, attacker.address);
        expect(await (await walletOf(bob.address)).getJettonBalance()).toBe(QRK(4));
    });

    it('lock_wallet для ещё не созданного кошелька: создаётся сразу заблокированным', async () => {
        await mint(alice.address, QRK(10));
        const xw = await walletOf(attacker.address);
        expect((await blockchain.getContract(xw.address)).accountState?.type).not.toBe('active');
        await minter.sendLockWallet(admin.getSender(), attacker.address, WalletStatus.fullyLocked);
        expect(await xw.getStatus()).toBe(3);
        const aw = await walletOf(alice.address);
        const r = await aw.sendTransfer(alice.getSender(), toNano('0.1'), QRK(1), attacker.address, alice.address);
        expect(r.transactions).toHaveTransaction({ to: xw.address, success: false, exitCode: Errors.incoming_locked });
        expect(await aw.getJettonBalance()).toBe(QRK(10));
    });

    it('lock_wallet: не админ — отказ (73); статус > 3 — отказ (80)', async () => {
        await mint(alice.address, QRK(1));
        let r = await minter.sendLockWallet(attacker.getSender(), alice.address, 3);
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        r = await minter.sendLockWallet(admin.getSender(), alice.address, 4);
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.invalid_status });
        expect(await (await walletOf(alice.address)).getStatus()).toBe(0);
    });

    it('set_status напрямую на кошелёк не от мастера — отказ (712)', async () => {
        await mint(alice.address, QRK(1));
        const aw = await walletOf(alice.address);
        const body = beginCell().storeUint(Op.set_status, 32).storeUint(0, 64).storeUint(0, 4).storeAddress(null).endCell();
        // даже сам владелец не может снять блокировку
        await minter.sendLockWallet(admin.getSender(), alice.address, 3);
        const r = await aw.sendRaw(alice.getSender(), body);
        expect(r.transactions).toHaveTransaction({ to: aw.address, success: false, exitCode: Errors.not_master });
        expect(await aw.getStatus()).toBe(3);
    });

    it('блокировка не забирает TON, которые уже лежат на кошельке', async () => {
        await mint(alice.address, QRK(1));
        const aw = await walletOf(alice.address);
        await alice.send({ to: aw.address, value: toNano('2') }); // пустое тело — просто пополнение
        const before = (await blockchain.getContract(aw.address)).balance;
        await minter.sendLockWallet(admin.getSender(), alice.address, 1);
        const after = (await blockchain.getContract(aw.address)).balance;
        expect(after).toBeGreaterThanOrEqual(before - toNano('0.001'));
    });

    // ------------------------------------------------------------------ принудительное сжигание

    it('force_burn: сжигает на заблокированном кошельке и уменьшает total_supply', async () => {
        await mint(attacker.address, QRK(3_067_163));
        await mint(alice.address, QRK(100));
        const xw = await walletOf(attacker.address);
        await minter.sendLockWallet(admin.getSender(), attacker.address, WalletStatus.fullyLocked);
        const r = await minter.sendForceBurn(admin.getSender(), attacker.address, QRK(3_067_163));
        expect(r.transactions).toHaveTransaction({ from: minter.address, to: xw.address, op: Op.burn, success: true });
        expect(r.transactions).toHaveTransaction({ from: xw.address, to: minter.address, op: Op.burn_notification, success: true });
        expect(r.transactions).toHaveTransaction({ from: minter.address, to: admin.address, op: Op.excesses });
        expect(await xw.getJettonBalance()).toBe(0n);
        expect(await minter.getTotalSupply()).toBe(QRK(100));
    });

    it('force_burn: не админ — отказ; больше баланса — ничего не меняется', async () => {
        await mint(alice.address, QRK(100));
        let r = await minter.sendForceBurn(attacker.getSender(), alice.address, QRK(1));
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        r = await minter.sendForceBurn(admin.getSender(), alice.address, QRK(101));
        expect(r.transactions).toHaveTransaction({ to: (await walletOf(alice.address)).address, success: false, exitCode: Errors.balance_error });
        expect(await (await walletOf(alice.address)).getJettonBalance()).toBe(QRK(100));
        expect(await minter.getTotalSupply()).toBe(QRK(100));
    });

    it('burn_notification от постороннего контракта — отказ (74)', async () => {
        await mint(alice.address, QRK(100));
        const body = beginCell().storeUint(Op.burn_notification, 32).storeUint(0, 64).storeCoins(QRK(100))
            .storeAddress(alice.address).storeAddress(attacker.address).endCell();
        const r = await attacker.send({ to: minter.address, value: toNano('0.1'), body });
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_valid_wallet });
        expect(await minter.getTotalSupply()).toBe(QRK(100));
    });

    // ------------------------------------------------------------------ администратор

    it('смена админа в два шага: change_admin -> claim_admin', async () => {
        const multisig = await blockchain.treasury('multisig');
        await minter.sendChangeAdmin(admin.getSender(), multisig.address);
        let s = await minter.getMinterState();
        expect(s.admin!.equals(admin.address)).toBe(true); // пока не подтверждено — админ прежний
        expect(s.nextAdmin!.equals(multisig.address)).toBe(true);

        let r = await minter.sendClaimAdmin(attacker.getSender());
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_next_admin });

        await minter.sendClaimAdmin(multisig.getSender());
        s = await minter.getMinterState();
        expect(s.admin!.equals(multisig.address)).toBe(true);
        expect(s.nextAdmin).toBeNull();

        r = await minter.sendMint(admin.getSender(), admin.address, QRK(1));
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        r = await minter.sendMint(multisig.getSender(), alice.address, QRK(1));
        expect(r.transactions).toHaveTransaction({ from: minter.address, success: true });
    });

    it('change_admin: не админ — отказ; можно отменить кандидата (null)', async () => {
        let r = await minter.sendChangeAdmin(attacker.getSender(), attacker.address);
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        await minter.sendChangeAdmin(admin.getSender(), bob.address);
        await minter.sendChangeAdmin(admin.getSender(), null);
        r = await minter.sendClaimAdmin(bob.getSender());
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_next_admin });
    });

    it('drop_admin: все админские операции недоступны навсегда, mintable=false', async () => {
        await mint(alice.address, QRK(1));
        await minter.sendDropAdmin(admin.getSender());
        const d = await minter.getJettonData();
        expect(d.admin).toBeNull();
        expect(d.mintable).toBe(false);
        for (const r of [
            await minter.sendMint(admin.getSender(), admin.address, QRK(1)),
            await minter.sendLockWallet(admin.getSender(), alice.address, 3),
            await minter.sendChangeAdmin(admin.getSender(), admin.address),
        ]) {
            expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        }
        // переводы продолжают работать
        const aw = await walletOf(alice.address);
        await aw.sendTransfer(alice.getSender(), toNano('0.1'), QRK(1), bob.address, alice.address);
        expect(await (await walletOf(bob.address)).getJettonBalance()).toBe(QRK(1));
    });

    it('change_content: меняет метаданные (только админ)', async () => {
        const newContent = buildOnchainContent({ name: 'QUARK', symbol: 'QRK', decimals: '9', image: 'https://example.com/v2.png' });
        let r = await minter.sendChangeContent(attacker.getSender(), newContent);
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        await minter.sendChangeContent(admin.getSender(), newContent);
        expect((await minter.getJettonData()).content.hash().equals(newContent.hash())).toBe(true);
    });

    it('withdraw_tons: остаток на мастере уходит админу, резерв 0.01 TON остаётся', async () => {
        await admin.send({ to: minter.address, value: toNano('5') });
        let r = await minter.sendWithdrawTons(attacker.getSender());
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.not_admin });
        r = await minter.sendWithdrawTons(admin.getSender());
        expect(r.transactions).toHaveTransaction({ from: minter.address, to: admin.address, op: Op.excesses });
        const bal = (await blockchain.getContract(minter.address)).balance;
        expect(bal).toBeLessThanOrEqual(toNano('0.011'));
        expect(bal).toBeGreaterThanOrEqual(toNano('0.009'));
    });

    it('неизвестная операция — 0xffff', async () => {
        const r = await admin.send({ to: minter.address, value: toNano('0.05'), body: beginCell().storeUint(0x12345678, 32).storeUint(0, 64).endCell() });
        expect(r.transactions).toHaveTransaction({ to: minter.address, success: false, exitCode: Errors.unknown_op });
    });

    // ------------------------------------------------------------------ стоимость операций (для скриптов)

    it('стоимость: mint, lock_wallet, force_burn', async () => {
        const spent = (txs: BlockchainTransaction[], who: Address) => {
            let out = 0n, back = 0n;
            for (const t of txs) {
                if (t.inMessage?.info.type !== 'internal') continue;
                if (t.inMessage.info.src.equals(who)) out += t.inMessage.info.value.coins;
                if (t.inMessage.info.dest.equals(who)) back += t.inMessage.info.value.coins;
            }
            return out - back;
        };
        const b0 = await admin.getBalance();
        const r1 = await minter.sendMint(admin.getSender(), alice.address, QRK(1));
        const mintCost = spent(r1.transactions, admin.address);
        const r2 = await minter.sendLockWallet(admin.getSender(), alice.address, 3, toNano('0.05'));
        const lockCost = spent(r2.transactions, admin.address);
        const r3 = await minter.sendLockWallet(admin.getSender(), bob.address, 3, toNano('0.05')); // с созданием кошелька
        const lockNewCost = spent(r3.transactions, admin.address);
        const r4 = await minter.sendForceBurn(admin.getSender(), alice.address, QRK(1));
        const burnCost = spent(r4.transactions, admin.address);
        console.log(
            `Стоимость для администратора (без комиссии его кошелька): mint ${fromNano(mintCost)} TON, ` +
                `lock ${fromNano(lockCost)} TON, lock+создание кошелька ${fromNano(lockNewCost)} TON, force_burn ${fromNano(burnCost)} TON`,
        );
        expect(mintCost).toBeLessThan(toNano('0.05'));
        expect(lockCost).toBeLessThan(toNano('0.03'));
        void b0;
    });
});
