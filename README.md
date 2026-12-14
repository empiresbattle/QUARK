# QUARK (QRK)

![QUARK Logo](https://yellow-narrow-turkey-189.mypinata.cloud/ipfs/bafkreigu3xti73ge2xeejjzimysgk6sczrcxwwil6sgtwbilifnmy24vx4)

## Description
💎 **QUARK** — is the in-game currency and serves as a part of economy of the game. The player can mine it through virtual mining in Empire's Battle universe. 🚀🔥

## Token Details
- **Name:** QUARK
- **Symbol:** QRK
- **Address:** 

## Смарт-контракт

QUARK — jetton в сети TON: стандарты TEP-74 и TEP-89, метаданные хранятся в контракте (TEP-64), язык FunC. В репозитории две версии контракта.

| Путь | Что это |
|---|---|
| `contracts/quark-v2/` | QUARK v2: мастер и кошелёк, схемы TL-B |
| `contracts/v1-original/` | QUARK v1: исходники первого контракта без изменений. Компилируются ровно в код, развёрнутый в сети: мастер `mg+Y3W+/Il7vgWXk5kQX7pMffuoABlNDnntdzcBkTNY=`, кошелёк `vrBoPr64kn/p/I7AoYvH3ReJlomCWhIeq0bFo6hg0M4=` |
| `wrappers/` | обёртки TypeScript: сообщения и get-методы контракта |
| `tests/` | 36 тестов в песочнице (`@ton/sandbox`): контракт v2, скрипты деплоя и администрирования, совпадение исходников v1 с кодом в сети |
| `scripts/` | деплой (`deployQuarkV2`) и операции администратора (`admin`) через Blueprint |
| `metadata/quark-v2.json` | метаданные токена, которые записываются в контракт при деплое |

### Что умеет QUARK v2

Переводы, сжигание и discovery работают как в v1. Добавлено:

- **Блокировка кошелька** (`lock_wallet`, только администратор):
  - `1` — исходящие: владелец не может переводить и сжигать;
  - `2` — входящие: переводы от других кошельков отклоняются и возвращаются отправителю, выпуск от мастера проходит;
  - `3` — полная блокировка;
  - `0` — снять блокировку.

  Работает и для адреса, у которого ещё нет кошелька: кошелёк создаётся сразу заблокированным.
- **Принудительное сжигание** (`force_burn`, только администратор): сжигает токены на кошельке владельца даже при блокировке, `total_supply` уменьшается.
- **Закрытие выпуска навсегда** (`close_mint`) и **потолок эмиссии** `max_supply`, который задаётся при деплое и потом не меняется.
- **Двухшаговая смена администратора:** `change_admin` назначает кандидата, `claim_admin` с адреса кандидата передаёт права. Есть необратимый `drop_admin`.
- **Защита учёта:** при выпуске `master_msg` обязан быть `internal_transfer`; если сообщение выпуска вернулось, `total_supply` откатывается.
- **`withdraw_tons`:** вывод накопившихся на мастере TON администратору.

Кошельки токена в TON — отдельные контракты, поэтому блокировка ставится на каждый кошелёк отдельно: единого флага, который останавливает все переводы сразу, в контракте нет.

Коды ошибок: `contracts/quark-v2/imports/errors.fc`. Схемы сообщений: `contracts/quark-v2/*.tlb`.

### Сборка и проверка

Нужен Node.js 20 или новее.

```powershell
npm ci
npm run build
npm test
```

`npm run build` компилирует v2 компилятором FunC 0.4.6 и пишет результат в `build/`. Code hash этой версии кода:

- мастер: `gVQvtyyq4IevFCTd6PBvtasKdlpe1m1yrQTcsCamMoc=`
- кошелёк: `YfKzEtWvqceQZ0P4NVLEaC5tebBhU/GtE6TuHUTpvpo=`

### Деплой и операции администратора

```powershell
npx blueprint run deployQuarkV2 --testnet --tonconnect
npx blueprint run admin --testnet --tonconnect
```

Для основной сети вместо `--testnet` указывается `--mainnet`.

- `deployQuarkV2` спрашивает адрес администратора и потолок эмиссии, показывает адрес будущего мастера и оба code hash и после подтверждения разворачивает мастер.
- `admin` показывает состояние мастера и кошелька владельца и выполняет операции администратора: блокировку и её снятие, принудительное сжигание, смену администратора, обновление метаданных, вывод TON, закрытие выпуска, отказ от прав. Любую операцию можно не отправлять, а вывести как сообщение (адрес, сумма, payload) — например, для заказа в мультиподписи.

## Websites
- 🌍 [Empire's Battle](https://empiresbattle.com)
- 🤖 [Telegram Bot](https://t.me/EmpiresBattleBot)

## Social Media
- 💬 [Telegram Chat](https://t.me/empiresbattle_chat)
- 📩 [Telegram Support](https://t.me/empiresbattle_support_bot)
- 🐦 [Twitter (X)](https://x.com/EmpiresBattle)
- 📺 [YouTube](https://www.youtube.com/@empiresbattle)
- 📸 [Instagram](https://www.instagram.com/empiresbattle)
- 🇷🇺 [VK](https://vk.com/empiresbattle_community)

Join the community and be part of the QUARK revolution! 🚀
