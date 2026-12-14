import {
    Address,
    beginCell,
    Builder,
    Cell,
    Contract,
    contractAddress,
    ContractProvider,
    Dictionary,
    Sender,
    SendMode,
    toNano,
} from '@ton/core';
import { createHash } from 'crypto';

export const Op = {
    // TEP-74 / TEP-89
    transfer: 0x0f8a7ea5,
    transfer_notification: 0x7362d09c,
    internal_transfer: 0x178d4519,
    excesses: 0xd53276db,
    burn: 0x595f07bc,
    burn_notification: 0x7bdd97de,
    provide_wallet_address: 0x2c76b973,
    take_wallet_address: 0xd1735400,
    // QUARK v1 (номера сохранены)
    mint: 21,
    change_admin: 3,
    change_content: 4,
    // QUARK v2
    claim_admin: 0x56c97402,
    drop_admin: 0x2845f8b4,
    lock_wallet: 0x19a14adf,
    force_burn: 0x348aa5dd,
    close_mint: 0x6ab49706,
    withdraw_tons: 0x6d8e5e3c,
    set_status: 0x50452911,
} as const;

export const Errors = {
    not_admin: 73,
    not_valid_wallet: 74,
    discovery_fee_not_matched: 75,
    mint_closed: 76,
    max_supply_exceeded: 77,
    invalid_mint_payload: 78,
    not_next_admin: 79,
    invalid_status: 80,
    not_owner: 705,
    balance_error: 706,
    not_valid_sender: 707,
    empty_forward_payload: 708,
    not_enough_ton: 709,
    outgoing_locked: 710,
    incoming_locked: 711,
    not_master: 712,
    unknown_op: 0xffff,
} as const;

/** Статус блокировки кошелька */
export const WalletStatus = {
    unlocked: 0,
    outgoingLocked: 1,
    incomingLocked: 2,
    fullyLocked: 3,
} as const;

export type QuarkMinterConfig = {
    admin: Address;
    content: Cell;
    walletCode: Cell;
    /** Потолок эмиссии в нано-единицах; 0 или undefined — без потолка */
    maxSupply?: bigint;
};

export function quarkMinterConfigToCell(config: QuarkMinterConfig): Cell {
    return beginCell()
        .storeCoins(0) // total_supply
        .storeAddress(config.admin)
        .storeAddress(null) // next_admin
        .storeUint(0, 1) // mint_closed
        .storeCoins(config.maxSupply ?? 0n)
        .storeRef(config.content)
        .storeRef(config.walletCode)
        .endCell();
}

// ---------- Метаданные TEP-64 (on-chain) ----------

const sha256 = (s: string) => createHash('sha256').update(s).digest();

function snakeCell(data: Buffer): Cell {
    // первый cell: префикс 0x00 + до 126 байт, следующие — по 127 байт
    const chunks: Buffer[] = [];
    let rest = data;
    let first = true;
    while (rest.length > 0 || first) {
        const n = first ? 126 : 127;
        chunks.push(rest.subarray(0, n));
        rest = rest.subarray(n);
        first = false;
    }
    let tail: Cell | null = null;
    for (let i = chunks.length - 1; i >= 0; i--) {
        const b: Builder = beginCell();
        if (i === 0) b.storeUint(0, 8);
        b.storeBuffer(chunks[i]);
        if (tail) b.storeRef(tail);
        tail = b.endCell();
    }
    return tail!;
}

export type JettonMetadata = {
    name: string;
    symbol: string;
    decimals: string;
    image?: string;
    description?: string;
    [key: string]: string | undefined;
};

/** On-chain метаданные (TEP-64), как у QUARK v1 */
export function buildOnchainContent(meta: JettonMetadata): Cell {
    const dict = Dictionary.empty(Dictionary.Keys.Buffer(32), Dictionary.Values.Cell());
    for (const [k, v] of Object.entries(meta)) {
        if (v === undefined) continue;
        dict.set(sha256(k), snakeCell(Buffer.from(v, 'utf8')));
    }
    return beginCell().storeUint(0, 8).storeDict(dict).endCell();
}

/** Off-chain метаданные (TEP-64): ссылка на JSON */
export function buildOffchainContent(uri: string): Cell {
    return beginCell().storeUint(1, 8).storeStringTail(uri).endCell();
}

// ---------- Контракт ----------

export class QuarkMinter implements Contract {
    constructor(
        readonly address: Address,
        readonly init?: { code: Cell; data: Cell },
    ) {}

    static createFromAddress(address: Address) {
        return new QuarkMinter(address);
    }

    static createFromConfig(config: QuarkMinterConfig, code: Cell, workchain = 0) {
        const data = quarkMinterConfigToCell(config);
        const init = { code, data };
        return new QuarkMinter(contractAddress(workchain, init), init);
    }

    async sendDeploy(provider: ContractProvider, via: Sender, value: bigint) {
        await provider.internal(via, {
            value,
            sendMode: SendMode.PAY_GAS_SEPARATELY,
            body: beginCell().endCell(),
        });
    }

    // --- тела сообщений (используются и скриптами массовой рассылки) ---

    static mintMessage(
        to: Address,
        jettonAmount: bigint,
        opts: {
            tonAmount?: bigint; // TON, уходящие на кошелёк получателя (создание + газ), излишек вернётся на responseAddress
            from?: Address | null;
            responseAddress?: Address | null;
            forwardTonAmount?: bigint;
            queryId?: bigint;
        } = {},
    ): Cell {
        const queryId = opts.queryId ?? 0n;
        const masterMsg = beginCell()
            .storeUint(Op.internal_transfer, 32)
            .storeUint(queryId, 64)
            .storeCoins(jettonAmount)
            .storeAddress(opts.from ?? null)
            .storeAddress(opts.responseAddress ?? null)
            .storeCoins(opts.forwardTonAmount ?? 0n)
            .storeBit(false) // forward_payload: пустой, inline
            .endCell();
        return beginCell()
            .storeUint(Op.mint, 32)
            .storeUint(queryId, 64)
            .storeAddress(to)
            .storeCoins(opts.tonAmount ?? toNano('0.05'))
            .storeRef(masterMsg)
            .endCell();
    }

    static lockWalletMessage(owner: Address, status: number, responseAddress: Address | null, queryId = 0n): Cell {
        return beginCell()
            .storeUint(Op.lock_wallet, 32)
            .storeUint(queryId, 64)
            .storeAddress(owner)
            .storeUint(status, 4)
            .storeAddress(responseAddress)
            .endCell();
    }

    static forceBurnMessage(owner: Address, jettonAmount: bigint, responseAddress: Address | null, queryId = 0n): Cell {
        return beginCell()
            .storeUint(Op.force_burn, 32)
            .storeUint(queryId, 64)
            .storeAddress(owner)
            .storeCoins(jettonAmount)
            .storeAddress(responseAddress)
            .endCell();
    }

    static changeAdminMessage(newAdmin: Address | null, queryId = 0n): Cell {
        return beginCell().storeUint(Op.change_admin, 32).storeUint(queryId, 64).storeAddress(newAdmin).endCell();
    }

    static simpleMessage(op: number, queryId = 0n): Cell {
        return beginCell().storeUint(op, 32).storeUint(queryId, 64).endCell();
    }

    static changeContentMessage(content: Cell, queryId = 0n): Cell {
        return beginCell().storeUint(Op.change_content, 32).storeUint(queryId, 64).storeRef(content).endCell();
    }

    static discoveryMessage(owner: Address, includeAddress: boolean, queryId = 0n): Cell {
        return beginCell()
            .storeUint(Op.provide_wallet_address, 32)
            .storeUint(queryId, 64)
            .storeAddress(owner)
            .storeBit(includeAddress)
            .endCell();
    }

    // --- отправка ---

    private async send(provider: ContractProvider, via: Sender, value: bigint, body: Cell) {
        await provider.internal(via, { value, sendMode: SendMode.PAY_GAS_SEPARATELY, body });
    }

    async sendMint(
        provider: ContractProvider,
        via: Sender,
        to: Address,
        jettonAmount: bigint,
        opts: { value?: bigint; tonAmount?: bigint; responseAddress?: Address | null; forwardTonAmount?: bigint; queryId?: bigint } = {},
    ) {
        const tonAmount = opts.tonAmount ?? toNano('0.05');
        await this.send(
            provider,
            via,
            opts.value ?? tonAmount + toNano('0.02'),
            QuarkMinter.mintMessage(to, jettonAmount, {
                tonAmount,
                responseAddress: opts.responseAddress ?? via.address ?? null,
                forwardTonAmount: opts.forwardTonAmount,
                queryId: opts.queryId,
            }),
        );
    }

    async sendLockWallet(provider: ContractProvider, via: Sender, owner: Address, status: number, value = toNano('0.05')) {
        await this.send(provider, via, value, QuarkMinter.lockWalletMessage(owner, status, via.address ?? null));
    }

    async sendForceBurn(provider: ContractProvider, via: Sender, owner: Address, jettonAmount: bigint, value = toNano('0.1')) {
        await this.send(provider, via, value, QuarkMinter.forceBurnMessage(owner, jettonAmount, via.address ?? null));
    }

    async sendChangeAdmin(provider: ContractProvider, via: Sender, newAdmin: Address | null, value = toNano('0.05')) {
        await this.send(provider, via, value, QuarkMinter.changeAdminMessage(newAdmin));
    }

    async sendClaimAdmin(provider: ContractProvider, via: Sender, value = toNano('0.05')) {
        await this.send(provider, via, value, QuarkMinter.simpleMessage(Op.claim_admin));
    }

    async sendDropAdmin(provider: ContractProvider, via: Sender, value = toNano('0.05')) {
        await this.send(provider, via, value, QuarkMinter.simpleMessage(Op.drop_admin));
    }

    async sendCloseMint(provider: ContractProvider, via: Sender, value = toNano('0.05')) {
        await this.send(provider, via, value, QuarkMinter.simpleMessage(Op.close_mint));
    }

    async sendChangeContent(provider: ContractProvider, via: Sender, content: Cell, value = toNano('0.05')) {
        await this.send(provider, via, value, QuarkMinter.changeContentMessage(content));
    }

    async sendWithdrawTons(provider: ContractProvider, via: Sender, value = toNano('0.05')) {
        await this.send(provider, via, value, QuarkMinter.simpleMessage(Op.withdraw_tons));
    }

    async sendDiscovery(provider: ContractProvider, via: Sender, owner: Address, includeAddress: boolean, value = toNano('0.1')) {
        await this.send(provider, via, value, QuarkMinter.discoveryMessage(owner, includeAddress));
    }

    // --- get-методы ---

    async getWalletAddress(provider: ContractProvider, owner: Address): Promise<Address> {
        const res = await provider.get('get_wallet_address', [{ type: 'slice', cell: beginCell().storeAddress(owner).endCell() }]);
        return res.stack.readAddress();
    }

    async getJettonData(provider: ContractProvider) {
        const res = await provider.get('get_jetton_data', []);
        return {
            totalSupply: res.stack.readBigNumber(),
            mintable: res.stack.readBoolean(),
            admin: res.stack.readAddressOpt(),
            content: res.stack.readCell(),
            walletCode: res.stack.readCell(),
        };
    }

    async getTotalSupply(provider: ContractProvider): Promise<bigint> {
        return (await this.getJettonData(provider)).totalSupply;
    }

    async getMinterState(provider: ContractProvider) {
        const res = await provider.get('get_minter_state', []);
        return {
            totalSupply: res.stack.readBigNumber(),
            maxSupply: res.stack.readBigNumber(),
            mintClosed: res.stack.readNumber() !== 0,
            admin: res.stack.readAddressOpt(),
            nextAdmin: res.stack.readAddressOpt(),
        };
    }
}
