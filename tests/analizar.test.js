'use strict';
const assert = require('assert');
const { project, estimateBeta, simulate, validarEstado } = require('../analizar.js');

function test(name, fn) {
    fn();
    console.log('PASS ' + name);
}

test('estado rechaza curvas con valores no finitos', () => {
    assert.throws(() => validarEstado({ curva: [{ t: Infinity, realizado: 0, capital: 0 }], abiertas: [], cerradas: [] }), /punto de curva inválido/);
});

test('proyección determinista con misma semilla', () => {
    const pares = Array.from({ length: 300 }, (_, i) => [Math.sin(i / 17) * 0.002, Math.cos(i / 19) * 0.001]);
    const beta = estimateBeta(pares).beta;
    const p = { beta, days: 7, paths: 800, seed: 1234, volDays: 7, volScale: true };
    const a = project(100, pares, p);
    const b = project(100, pares, p);
    assert.deepStrictEqual(a.bands, b.bands);
});

test('posición inicial puede desactivarse sin tocar el grid', () => {
    const velas = [];
    let precio = 100;
    for (let i = 0; i < 170; i++) {
        const anterior = precio;
        precio *= 1 + (i % 11 === 0 ? -0.004 : 0.001);
        velas.push({ t: i * 3600000, o: anterior, h: Math.max(anterior, precio) * 1.002, l: Math.min(anterior, precio) * 0.998, c: precio });
    }
    const params = { lo: 90, hi: 110, N: 20, mode: 'long', leverage: 2, margin: 200, sizing: 'binance', closeOnExit: true, maker: 0.00018, taker: 0.00045, mmr: 0.005, horDias: 7, fund: [], sl: 0.5, tp: 0 };
    const con = simulate(velas, { ...params, inicialPos: 'si' });
    const sin = simulate(velas, { ...params, inicialPos: 'no' });
    assert.strictEqual(con.error, undefined);
    assert.strictEqual(sin.error, undefined);
    assert.notStrictEqual(con.pnlEnd, sin.pnlEnd);
});
