# QUARK (QRK)

<img src="https://yellow-narrow-turkey-189.mypinata.cloud/ipfs/bafkreigu3xti73ge2xeejjzimysgk6sczrcxwwil6sgtwbilifnmy24vx4" alt="QUARK logo" width="96">

Quark (QRK) plays an important role in the [Empire's Battle](https://empiresbattle.com) in-game economy. It can be mined in the Mine and used for various in-game activities and mechanics, including item synthesis.

## Current token on TON mainnet

**[View the QUARK v2 master contract on Tonviewer](https://tonviewer.com/EQC6Yf3gvRmtUfGE35dG5HWz4qCKKfJQBmEoXCFDDWiPOY6F)**

| Property | Value |
| --- | --- |
| Jetton master address | `EQC6Yf3gvRmtUfGE35dG5HWz4qCKKfJQBmEoXCFDDWiPOY6F` |
| Name | QUARK |
| Symbol | QRK |
| Decimals | 9 |
| Maximum supply | 21,000,000 QRK |

Use the master address above to identify QUARK v2. Each holder has a separate jetton wallet contract that records their QRK balance.

## Smart contracts

The contracts are written in FunC. They implement jetton transfers and burns (TEP-74), wallet discovery (TEP-89), and on-chain token metadata (TEP-64).

| Path | Contents |
| --- | --- |
| [`contracts/quark-v2/`](contracts/quark-v2/) | Current master and wallet contracts, including TL-B message schemas |
| [`contracts/v1-original/`](contracts/v1-original/) | Archived, unmodified source of the original QUARK contracts |
| [`wrappers/`](wrappers/) | TypeScript helpers for building messages and calling get methods |
| [`tests/`](tests/) | Sandbox tests for v2, deployment and administration scripts, and checks against the original v1 code hashes |
| [`scripts/`](scripts/) | Blueprint scripts for deployment and administration |
| [`metadata/quark-v2.json`](metadata/quark-v2.json) | Token metadata that the deployment script stores on-chain |

### Wallet restrictions

The administrator can use `lock_wallet` to set restrictions on an individual QRK wallet. If the wallet does not yet exist, the master deploys it with the requested restrictions. There is no global transfer switch.

| Status | Effect |
| --- | --- |
| `0` | Removes all restrictions on the wallet. |
| `1` | Prevents the holder from transferring or burning QRK. |
| `2` | Rejects transfers from other holders and returns the tokens to the sender. |
| `3` | Applies both incoming and outgoing restrictions. |

The wallet can still receive newly minted QRK from the master under any of these restrictions. The administrator can also use `force_burn` to burn QRK from a restricted wallet, reducing `total_supply`.

### Supply and administration

- **Supply cap.** The deployer sets `max_supply` once at deployment. The current mainnet cap is 21,000,000 QRK. For a new deployment, a value of `0` means no cap.
- **Minting.** The administrator can permanently disable minting with `close_mint`. The master requires an `internal_transfer` message in `master_msg` and reverses the increase in `total_supply` if the mint message bounces.
- **Administrator transfer.** The current administrator nominates a successor with `change_admin`. The nominee must call `claim_admin` to accept the role.
- **Renouncing control.** `drop_admin` permanently clears both the administrator and the pending nominee. Any wallet restrictions still in place can no longer be lifted.
- **TON withdrawal.** `withdraw_tons` sends accumulated TON to the administrator and reserves 0.01 TON for storage.

See the [error codes](contracts/quark-v2/imports/errors.fc) and the TL-B schemas for the [master](contracts/quark-v2/jetton-minter.tlb) and [wallet](contracts/quark-v2/jetton-wallet.tlb).

## Build and test

Use Node.js 20 or later. From the repository root, run the following commands.

```sh
npm ci
npm run build
npm test
```

The build uses FunC 0.4.6 and writes the compiled v2 contracts to `build/`. The tests use `@ton/sandbox` and verify that the original v1 source compiles to the deployed v1 code.

### Contract code hashes

Compare these Base64-encoded code hashes with the compiled contracts to verify the version.

| Version | Contract | Code hash |
| --- | --- | --- |
| v2 (current) | Master | `gVQvtyyq4IevFCTd6PBvtasKdlpe1m1yrQTcsCamMoc=` |
| v2 (current) | Wallet | `YfKzEtWvqceQZ0P4NVLEaC5tebBhU/GtE6TuHUTpvpo=` |
| v1 (archived) | Master | `mg+Y3W+/Il7vgWXk5kQX7pMffuoABlNDnntdzcBkTNY=` |
| v1 (archived) | Wallet | `vrBoPr64kn/p/I7AoYvH3ReJlomCWhIeq0bFo6hg0M4=` |

## Deployment and administration

The examples use TON testnet and TonConnect. To use mainnet, replace `--testnet` with `--mainnet` and verify the network and destination address before signing.

```sh
npx blueprint run deployQuarkV2 --testnet --tonconnect
npx blueprint run admin --testnet --tonconnect
```

- [`deployQuarkV2`](scripts/deployQuarkV2.ts) prompts for the administrator address and supply cap. It displays the proposed master address and both code hashes before asking for confirmation.
- [`admin`](scripts/admin.ts) reads the master and holder wallet state. It supports wallet restrictions, forced burns, administrator changes, metadata updates, TON withdrawals, permanent mint closure, and renouncing administrator rights. For multisig review, it can print the destination, TON amount, and Base64 payload without sending a transaction.

## Game and community

- [Empire's Battle website](https://empiresbattle.com) · [Play on Telegram](https://t.me/EmpiresBattleBot)
- [Telegram community](https://t.me/empiresbattle_chat) · [Telegram support](https://t.me/empiresbattle_support_bot)
- [X](https://x.com/EmpiresBattle) · [YouTube](https://www.youtube.com/@empiresbattle) · [Instagram](https://www.instagram.com/empiresbattle) · [VK](https://vk.com/empiresbattle_community)
