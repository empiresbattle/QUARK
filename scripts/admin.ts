// Разовые операции администратора QUARK v2.
//   npx blueprint run admin --mainnet --tonconnect
//
// Каждую операцию можно либо отправить сразу (кошелёк-администратор через TonConnect/мнемонику),
// либо только показать тело сообщения (адрес, сумма TON, payload в base64) — например, чтобы
// создать заказ в мультиподписи, если администратор — multisig.

import { Address, Cell, fromNano, toNano } from '@ton/core';
import { NetworkProvider } from '@ton/blueprint';
import { QuarkMinter, Op, WalletStatus, buildOnchainContent, JettonMetadata } from '../wrappers/QuarkMinter';
import { QuarkWallet } from '../wrappers/QuarkWallet';
import fs from 'fs';

type Action =
    | 'info' | 'wallet' | 'lock' | 'unlock' | 'force_burn' | 'close_mint' | 'change_admin'
    | 'claim_admin' | 'change_metadata' | 'withdraw_tons' | 'drop_admin';

const titles: Record<Action, string> = {
    info: 'Состояние мастера',
    wallet: 'Состояние кошелька владельца (баланс, блокировка)',
    lock: 'Заблокировать кошелёк владельца',
    unlock: 'Снять блокировку с кошелька владельца',
    force_burn: 'Сжечь токены на кошельке владельца',
    close_mint: 'Закрыть выпуск НАВСЕГДА (после миграции)',
    change_admin: 'Назначить нового администратора (шаг 1 из 2)',
    claim_admin: 'Принять права администратора (шаг 2, с кошелька нового админа)',
    change_metadata: 'Обновить метаданные из metadata/quark-v2.json',
    withdraw_tons: 'Вывести накопившиеся на мастере TON администратору',
    drop_admin: 'Отказаться от прав администратора НАВСЕГДА',
};

export async function run(provider: NetworkProvider, args: string[]) {
    const ui = provider.ui();
    const masterAddr = args[0] ? Address.parse(args[0]) : await ui.inputAddress('Адрес мастера QUARK v2:');
    const minter = provider.open(QuarkMinter.createFromAddress(masterAddr));
    const st = await minter.getMinterState();
    ui.write(`Мастер ${masterAddr.toString()}\n  admin: ${st.admin?.toString() ?? 'нет'}\n  кандидат: ${st.nextAdmin?.toString() ?? 'нет'}\n  total_supply: ${fromNano(st.totalSupply)} QRK; max_supply: ${st.maxSupply === 0n ? 'нет' : fromNano(st.maxSupply)}; выпуск закрыт: ${st.mintClosed}`);

    const action = await ui.choose('Операция:', Object.keys(titles) as Action[], (a) => titles[a]);

    const deliver = async (body: Cell, value: bigint, what: string) => {
        ui.write(`\n${what}\n  получатель: ${masterAddr.toString()}\n  TON: ${fromNano(value)}\n  payload (base64): ${body.toBoc().toString('base64')}`);
        const mode = await ui.choose('Отправить?', ['send', 'print'], (m) =>
            m === 'send' ? 'Отправить сейчас с подключённого кошелька' : 'Только показать (для мультиподписи и т. п.)',
        );
        if (mode === 'print') return;
        await provider.sender().send({ to: masterAddr, value, body });
        ui.write('Отправлено. Проверьте результат в обозревателе (tonviewer.com) через 10–20 секунд.');
    };
    const me = provider.sender().address ?? null;

    switch (action) {
        case 'info':
            return;
        case 'wallet': {
            const owner = await ui.inputAddress('Адрес владельца:');
            const w = provider.open(QuarkWallet.createFromAddress(await minter.getWalletAddress(owner)));
            ui.write(`jetton-кошелёк: ${w.address.toString()}\n  баланс: ${fromNano(await w.getJettonBalance())} QRK\n  статус: ${await w.getStatus()} (0 — нет, 1 — исходящие, 2 — входящие, 3 — полная)`);
            return;
        }
        case 'lock':
        case 'unlock': {
            const owner = await ui.inputAddress('Адрес владельца (не jetton-кошелька!):');
            const status =
                action === 'unlock'
                    ? WalletStatus.unlocked
                    : await ui.choose('Тип блокировки:', [1, 2, 3], (s) =>
                          s === 1 ? '1 — исходящие (нельзя отправлять и сжигать)' : s === 2 ? '2 — входящие (нельзя получать)' : '3 — полная');
            return deliver(QuarkMinter.lockWalletMessage(owner, status, me), toNano('0.05'), `lock_wallet: ${owner.toString()} -> статус ${status}`);
        }
        case 'force_burn': {
            const owner = await ui.inputAddress('Адрес владельца:');
            const w = provider.open(QuarkWallet.createFromAddress(await minter.getWalletAddress(owner)));
            const bal = await w.getJettonBalance();
            const s = (await ui.input(`Сколько QRK сжечь (Enter — весь баланс ${fromNano(bal)}):`)).trim();
            const amount = s === '' ? bal : toNano(s);
            if (!(await ui.prompt(`Сжечь ${fromNano(amount)} QRK у ${owner.toString()}? Это необратимо.`))) return;
            return deliver(QuarkMinter.forceBurnMessage(owner, amount, me), toNano('0.1'), 'force_burn');
        }
        case 'close_mint':
            if (!(await ui.prompt('Закрыть выпуск НАВСЕГДА? Отменить будет невозможно.'))) return;
            return deliver(QuarkMinter.simpleMessage(Op.close_mint), toNano('0.05'), 'close_mint');
        case 'change_admin': {
            const next = await ui.inputAddress('Адрес нового администратора (например, мультиподписи):');
            return deliver(QuarkMinter.changeAdminMessage(next), toNano('0.05'), `change_admin -> ${next.toString()} (вступит в силу после claim_admin с этого адреса)`);
        }
        case 'claim_admin':
            return deliver(QuarkMinter.simpleMessage(Op.claim_admin), toNano('0.05'), 'claim_admin (отправлять с кошелька кандидата)');
        case 'change_metadata': {
            const meta = JSON.parse(fs.readFileSync('metadata/quark-v2.json', 'utf8')) as JettonMetadata;
            ui.write(JSON.stringify(meta, null, 2));
            return deliver(QuarkMinter.changeContentMessage(buildOnchainContent(meta)), toNano('0.05'), 'change_content');
        }
        case 'withdraw_tons':
            return deliver(QuarkMinter.simpleMessage(Op.withdraw_tons), toNano('0.02'), 'withdraw_tons');
        case 'drop_admin':
            if (!(await ui.prompt('Отказаться от прав администратора НАВСЕГДА? Блокировки и сжигание станут невозможны.'))) return;
            if (!(await ui.prompt('Точно? Это последнее подтверждение.'))) return;
            return deliver(QuarkMinter.simpleMessage(Op.drop_admin), toNano('0.05'), 'drop_admin');
    }
}
