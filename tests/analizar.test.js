'use strict';
const assert = require('assert');
const { project, estimateBeta, simulate, validarEstado } = require('../analizar.js');
const { miningContextAt } = require('../tools/miner-context.js');

function test(name, fn) {
    fn();
    console.log('PASS ' + name);
}

test('estado rechaza curvas con valores no finitos', () => {
    assert.throws(() => validarEstado({ curva: [{ t: Infinity, realizado: 0, capital: 0 }], abiertas: [], cerradas: [] }), /punto de curva inválido/);
});

test('features del minero excluyen la vela que empieza al entrar', () => {
    const hour = 3600000;
    const H = Array.from({ length: 101 }, (_, i) => ({ t: (1100 + i) * hour }));
    const btc = Array.from({ length: 1201 }, (_, i) => ({ t: i * hour, c: 100 + i }));
    btc[1200].c = 0.1;
    const atrValues = new Float64Array(101), atrMeans = new Float64Array(101);
    atrValues[99] = 2; atrMeans[99] = 1;
    atrValues[100] = 999; atrMeans[100] = 1;
    const result = miningContextAt({ H, btc, atrValues, atrMeans, i0: 100 });
    assert.strictEqual(result.btcRet30d, (1299 / 579 - 1) * 100);
    assert.strictEqual(result.btcSma50, 'sobre');
    assert.strictEqual(result.atrRatio, 2);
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

function oscila(n) { // oscila 96–104: nunca sale de 90–110, no dispara salidas
    const velas = [];
    let precio = 100;
    for (let i = 0; i < n; i++) {
        const anterior = precio;
        precio = 100 + 4 * Math.sin(i / 6);
        velas.push({ t: i * 3600000, o: anterior, c: precio, h: Math.max(anterior, precio) + 0.05, l: Math.min(anterior, precio) - 0.05 });
    }
    return velas;
}

test('el horizonte cierra a los 7 días completos, no antes', () => {
    const velas = oscila(170);
    const p = { lo: 90, hi: 110, N: 20, mode: 'long', leverage: 2, margin: 200, sizing: 'binance', closeOnExit: false, maker: 0.00018, taker: 0.00045, mmr: 0.005, horDias: 7, fund: [], sl: 0, tp: 0 };
    // 134 velas (134 h < 168 h): aún no es el horizonte — la operación sigue abierta
    assert.strictEqual(simulate(velas.slice(0, 134), p).cerrada, false);
    // 168 velas = 168 h transcurridas: horizonte completo
    assert.strictEqual(simulate(velas.slice(0, 168), p).cerrada, true);
});

test('el cierre por horizonte paga taker sobre la posición abierta', () => {
    const velas = [];
    let precio = 100;
    for (let i = 0; i < 168; i++) {
        const anterior = precio;
        precio *= 1.001; // alcista sostenida, dentro del rango
        velas.push({ t: i * 3600000, o: anterior, c: precio, h: Math.max(anterior, precio) + 0.05, l: Math.min(anterior, precio) - 0.05 });
    }
    const base = { lo: 90, hi: 200, N: 20, mode: 'long', leverage: 2, margin: 200, sizing: 'binance', closeOnExit: false, maker: 0, taker: 0, mmr: 0.005, horDias: 7, fund: [], sl: 0, tp: 0, inicialPos: 'no' };
    const sinTaker = simulate(velas, base);
    const conTaker = simulate(velas, { ...base, taker: 0.0005 });
    assert.ok(conTaker.posEnd !== 0); // hay posición abierta al llegar el horizonte
    const diferencia = sinTaker.pnlEnd - conTaker.pnlEnd;
    assert.ok(Math.abs(diferencia - Math.abs(conTaker.posEnd) * conTaker.q * velas[167].c * 0.0005) < 0.01,
        'la diferencia debe ser exactamente el taker de cerrar |posición| × q × precio final');
});

test('el resultado cambia entre rutas intravela', () => {
    const velas = [{ t: 0, o: 100, h: 108, l: 92, c: 100 }];
    const p = { lo: 95, hi: 105, N: 10, mode: 'long', leverage: 2, margin: 200, sizing: 'binance', closeOnExit: false, maker: 0, taker: 0, mmr: 0.005, horDias: 1, fund: [], sl: 0.01, tp: 0.01 };
    const defaultPath = simulate(velas, p);
    const directional = simulate(velas, { ...p, pathMode: 'directional' });
    const highFirst = simulate(velas, { ...p, pathMode: 'high-first' });
    const lowFirst = simulate(velas, { ...p, pathMode: 'low-first' });
    assert.strictEqual(defaultPath.pnlEnd, directional.pnlEnd);
    assert.notStrictEqual(highFirst.pnlEnd, lowFirst.pnlEnd);
});

test('el PnL sin funding se recupera sumando el funding pagado', () => {
    const velas = oscila(168);
    const p = { lo: 90, hi: 110, N: 20, mode: 'long', leverage: 2, margin: 200, sizing: 'binance', closeOnExit: false, maker: 0, taker: 0, mmr: 0.005, horDias: 7, fund: [], sl: 0, tp: 0 };
    const sinFunding = simulate(velas, p);
    const conFunding = simulate(velas, { ...p, fund: [{ t: velas[1].t, r: 0.0001 }] });
    assert.ok(conFunding.funding > 0);
    assert.ok(Math.abs((conFunding.pnlEnd + conFunding.funding) - sinFunding.pnlEnd) <= 0.01);
});

test('funding se liquida al abrir la vela con la posición previa a sus fills', () => {
    const velas = [{ t: 0, o: 100, h: 108, l: 92, c: 104 }];
    const p = { lo: 90, hi: 110, N: 20, mode: 'long', leverage: 2, margin: 200, sizing: 'binance', closeOnExit: false, maker: 0, taker: 0, mmr: 0.005, horDias: 1, fund: [{ t: 0, r: 0.01 }], sl: 0, tp: 0 };
    const result = simulate(velas, p);
    assert.strictEqual(result.funding, 1.1);
});

test('el tamaño por orden respeta el esquema elegido', () => {
    const velas = oscila(168);
    const P0 = velas[0].o;
    const base = { lo: 90, hi: 110, N: 20, mode: 'long', leverage: 2, margin: 200, sizing: 'binance', closeOnExit: false, maker: 0.0002, taker: 0.0005, mmr: 0.005, horDias: 7, fund: [], sl: 0, tp: 0 };
    const qb = simulate(velas, { ...base, sizing: 'binance' }).q;
    const qe = simulate(velas, { ...base, sizing: 'equal' }).q;
    const qs = simulate(velas, { ...base, sizing: 'side' }).q;
    assert.ok(Math.abs(qb - (200 * 2) / (2 * 20 * P0)) < 1e-9, 'binance: M×A/(2×N×P0)');
    assert.ok(Math.abs(qe - (200 * 2) / (20 * P0)) < 1e-9, 'repartido: M×A/(N×P0)');
    const nBelow = 20 - Math.ceil(P0 - 90); // niveles bajo P0 con paso 1
    assert.ok(Math.abs(qs - (200 * 2) / (Math.max(nBelow, 1) * P0)) < 1e-9, 'lado completo: M×A/(nB×P0)');
});
