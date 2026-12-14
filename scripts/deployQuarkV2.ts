// Деплой мастера QUARK v2.
//   npx blueprint run deployQuarkV2 --testnet --tonconnect
//   npx blueprint run deployQuarkV2 --mainnet --tonconnect
// Метаданные берутся из metadata/quark-v2.json (on-chain, TEP-64 — как у QUARK v1).

import { Address, fromNano, toNano } from '@ton/core';
import { compile, NetworkProvider } from '@ton/blueprint';
import { QuarkMinter, buildOnchainContent, JettonMetadata } from '../wrappers/QuarkMinter';
import metadata from '../metadata/quark-v2.json';

export async function run(provider: NetworkProvider) {
    const ui = provider.ui();
    const sender = provider.sender().address;
    if (!sender) throw new Error('Не удалось определить адрес кошелька-отправителя');

    ui.write(`Сеть: ${provider.network()}`);
    ui.write(`Кошелёк-отправитель: ${sender.toString()}`);
    const admin: Address = await ui.inputAddress(
        'Адрес администратора нового токена (Enter — кошелёк-отправитель). Им будет выполняться массовый выпуск:',
        sender,
    );
    const capStr = (await ui.input('Потолок эмиссии в QRK (Enter — 21000000, 0 — без потолка):')).trim();
    const maxSupply = toNano(capStr === '' ? '21000000' : capStr);

    const minterCode = await compile('QuarkMinter');
    const walletCode = await compile('QuarkWallet');
    const content = buildOnchainContent(metadata as JettonMetadata);
    const minter = provider.open(QuarkMinter.createFromConfig({ admin, content, walletCode, maxSupply }, minterCode));

    ui.write('\n----- Проверьте параметры -----');
    ui.write(`Адрес мастера QUARK v2: ${minter.address.toString()}`);
    ui.write(`Администратор:          ${admin.toString()}`);
    ui.write(`Потолок эмиссии:        ${maxSupply === 0n ? 'нет' : fromNano(maxSupply) + ' QRK'}`);
    ui.write(`Метаданные:             ${metadata.name} / ${metadata.symbol} / decimals ${metadata.decimals}`);
    ui.write(`Изображение:            ${metadata.image}`);
    ui.write(`code_hash мастера:      ${minterCode.hash().toString('base64')}`);
    ui.write(`code_hash кошелька:     ${walletCode.hash().toString('base64')}`);

    if (await provider.isContractDeployed(minter.address)) {
        ui.write('Мастер с такими параметрами уже развёрнут — повторный деплой не нужен.');
        return;
    }
    if (!(await ui.prompt('Развернуть мастер с этими параметрами?'))) return;

    await minter.sendDeploy(provider.sender(), toNano('0.1'));
    await provider.waitForDeploy(minter.address, 30);

    const jd = await minter.getJettonData();
    const st = await minter.getMinterState();
    ui.write('\n----- Развёрнуто -----');
    ui.write(`Мастер:       ${minter.address.toString()}`);
    ui.write(`admin:        ${jd.admin?.toString()}`);
    ui.write(`mintable:     ${jd.mintable}`);
    ui.write(`total_supply: ${fromNano(jd.totalSupply)}`);
    ui.write(`max_supply:   ${fromNano(st.maxSupply)}`);
    ui.write(`Сохраните адрес мастера — он нужен для всех дальнейших операций (scripts/admin.ts)`);
}
