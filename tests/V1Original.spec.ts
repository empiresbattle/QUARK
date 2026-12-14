// QUARK v2 основан на исходниках v1 из github.com/empiresbattle/QUARK.
// Тест подтверждает, что эти исходники — именно тот код, что развёрнут в сети,
// и что сборщик метаданных v2 даёт ту же ячейку content, что у v1.
import { compileFunc } from '@ton-community/func-js';
import { Cell } from '@ton/core';
import fs from 'fs';
import path from 'path';
import { buildOnchainContent } from '../wrappers/QuarkMinter';

const dir = path.join(__dirname, '..', 'contracts', 'v1-original');

async function codeHash(target: string) {
    const r = await compileFunc({ targets: [target], sources: (p: string) => fs.readFileSync(path.join(dir, p)).toString() });
    if (r.status === 'error') throw new Error(r.message);
    return Cell.fromBoc(Buffer.from(r.codeBoc, 'base64'))[0].hash().toString('base64');
}

describe('QUARK v1 (исходники = код в сети)', () => {
    it('мастер v1: code_hash совпадает с EQDPcsUQ…BIALh', async () => {
        expect(await codeHash('jetton-minter.fc')).toBe('mg+Y3W+/Il7vgWXk5kQX7pMffuoABlNDnntdzcBkTNY=');
    });

    it('кошелёк v1: code_hash совпадает с кошельками холдеров', async () => {
        expect(await codeHash('jetton-wallet.fc')).toBe('vrBoPr64kn/p/I7AoYvH3ReJlomCWhIeq0bFo6hg0M4=');
    });

    it('метаданные: сборщик v2 воспроизводит content v1 бит в бит', () => {
        const c = buildOnchainContent({
            name: 'QUARK',
            symbol: 'QRK',
            decimals: '9',
            image: 'https://yellow-narrow-turkey-189.mypinata.cloud/ipfs/bafkreigu3xti73ge2xeejjzimysgk6sczrcxwwil6sgtwbilifnmy24vx4',
        });
        // hash ячейки content из get_jetton_data мастера v1 (tonapi, 13.12.2026)
        expect(c.hash().toString('hex')).toBe('1d103fc191567cfac548752ea839953aede399d943b8a12ff67ea27a3db5f206');
    });
});
