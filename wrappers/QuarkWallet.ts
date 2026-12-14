import { Address, beginCell, Cell, Contract, ContractProvider, Sender, SendMode, toNano } from '@ton/core';
import { Op } from './QuarkMinter';

export class QuarkWallet implements Contract {
    constructor(readonly address: Address) {}

    static createFromAddress(address: Address) {
        return new QuarkWallet(address);
    }

    static transferMessage(
        jettonAmount: bigint,
        to: Address,
        responseAddress: Address | null,
        forwardTonAmount = 0n,
        forwardPayload: Cell | null = null,
        queryId = 0n,
    ): Cell {
        return beginCell()
            .storeUint(Op.transfer, 32)
            .storeUint(queryId, 64)
            .storeCoins(jettonAmount)
            .storeAddress(to)
            .storeAddress(responseAddress)
            .storeMaybeRef(null) // custom_payload
            .storeCoins(forwardTonAmount)
            .storeMaybeRef(forwardPayload) // forward_payload: Either Cell ^Cell
            .endCell();
    }

    static burnMessage(jettonAmount: bigint, responseAddress: Address | null, queryId = 0n): Cell {
        return beginCell()
            .storeUint(Op.burn, 32)
            .storeUint(queryId, 64)
            .storeCoins(jettonAmount)
            .storeAddress(responseAddress)
            .storeMaybeRef(null)
            .endCell();
    }

    async sendTransfer(
        provider: ContractProvider,
        via: Sender,
        value: bigint,
        jettonAmount: bigint,
        to: Address,
        responseAddress: Address | null,
        forwardTonAmount = 0n,
        forwardPayload: Cell | null = null,
    ) {
        await provider.internal(via, {
            value,
            sendMode: SendMode.PAY_GAS_SEPARATELY,
            body: QuarkWallet.transferMessage(jettonAmount, to, responseAddress, forwardTonAmount, forwardPayload),
        });
    }

    async sendBurn(provider: ContractProvider, via: Sender, value: bigint, jettonAmount: bigint, responseAddress: Address | null) {
        await provider.internal(via, {
            value,
            sendMode: SendMode.PAY_GAS_SEPARATELY,
            body: QuarkWallet.burnMessage(jettonAmount, responseAddress),
        });
    }

    /** Произвольное сообщение (для тестов: попытка set_status не от мастера и т. п.) */
    async sendRaw(provider: ContractProvider, via: Sender, body: Cell, value = toNano('0.05')) {
        await provider.internal(via, { value, sendMode: SendMode.PAY_GAS_SEPARATELY, body });
    }

    async getJettonBalance(provider: ContractProvider): Promise<bigint> {
        const state = await provider.getState();
        if (state.state.type !== 'active') return 0n;
        const res = await provider.get('get_wallet_data', []);
        return res.stack.readBigNumber();
    }

    async getWalletData(provider: ContractProvider) {
        const res = await provider.get('get_wallet_data', []);
        return {
            balance: res.stack.readBigNumber(),
            owner: res.stack.readAddress(),
            master: res.stack.readAddress(),
            code: res.stack.readCell(),
        };
    }

    async getStatus(provider: ContractProvider): Promise<number> {
        const state = await provider.getState();
        if (state.state.type !== 'active') return 0;
        const res = await provider.get('get_status', []);
        return res.stack.readNumber();
    }
}
