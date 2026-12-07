// Browser acceptance sample for the Crossy Road state chain.
//
// Serves the repository itself (no engine build needed for the default three.js
// comparison engine, which loads the pinned three.module WebGPU build from CDN)
// and drives the REAL index.html + main.js in headless Chrome/Edge over CDP:
//
//   node examples/ports/crossy-road/acceptance/browser-check.mjs
//   node .../browser-check.mjs --engine=wamr3d   # after `npm run build`
//
// It scripts deterministic boards through the page's window.__crossy hook and
// uses real keyboard/button events and the real requestAnimationFrame loop to
// verify the three paths end-to-end: normal driving, mid-step crash lock, and
// Retry reset + re-play. The Node runner (run.mjs) is the zero-browser sample;
// this file is the optional browser-level verification (A1-A5 in a real page).

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	safeBoardRows,
	crashMidStepRows,
	crashAfterScoreRows,
	loopLaneRows,
} from './scenarios.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const repoRoot = path.resolve( here, '..', '..', '..', '..' );
const engine = ( process.argv.find( ( a ) => a.startsWith( '--engine=' ) )?.split( '=' )[ 1 ] ) ?? 'three';
const shotsDir = path.join( here, 'results' );
fs.mkdirSync( shotsDir, { recursive: true } );

let failures = 0;
let checks = 0;
const problems = [];

function ok( name, condition, detail = '' ) {

	checks ++;
	if ( condition ) {

		console.log( `  PASS  ${ name }` );

	} else {

		failures ++;
		console.log( `  FAIL  ${ name }${ detail ? `  (${ detail })` : '' }` );

	}

}

function section( title ) {

	console.log( `\n=== ${ title } [engine=${ engine }] ===` );

}

const sleep = ( ms ) => new Promise( ( resolve ) => setTimeout( resolve, ms ) );

// ---------------------------------------------------------------- static server

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.ico': 'image/x-icon',
	'.wasm': 'application/wasm',
};

const server = http.createServer( ( request, response ) => {

	let file = path.join( repoRoot, decodeURIComponent( new URL( request.url, 'http://127.0.0.1' ).pathname ) );
	if ( ! file.startsWith( repoRoot ) ) {

		response.writeHead( 403 ).end();
		return;

	}
	if ( fs.existsSync( file ) && fs.statSync( file ).isDirectory() ) file = path.join( file, 'index.html' );

	fs.readFile( file, ( error, data ) => {

		if ( error ) {

			response.writeHead( 404 ).end( 'not found' );
			return;

		}
		response.writeHead( 200, {
			'Content-Type': MIME[ path.extname( file ) ] ?? 'application/octet-stream',
			'Cache-Control': 'no-store',
		} ).end( data );

	} );

} );

await new Promise( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
const serverPort = server.address().port;
const baseUrl = `http://127.0.0.1:${ serverPort }/examples/ports/crossy-road/index.html`;
const pageUrl = engine === 'three' ? `${ baseUrl }?engine=three` : baseUrl;

// ---------------------------------------------------------------- browser launch
//
// Chrome/Edge versions newer than ~136 refuse --remote-debugging-port on some
// launch configurations unless the profile is a fresh non-default dir (and a
// few builds still reject it). Probe every installed browser and keep the first
// whose DevTools endpoint actually answers, so the sample runs on this machine
// (Edge 158 works where Chrome 158 does not) and elsewhere.

const browserCandidates = [
	'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
	'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
	'C:/Program Files/Google/Chrome/Application/chrome.exe',
	'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	'/usr/bin/google-chrome',
	'/usr/bin/chromium',
];
const browsers = browserCandidates.filter( ( candidate ) => fs.existsSync( candidate ) );
if ( browsers.length === 0 ) {

	console.log( 'SKIP  未找到 Chrome/Edge，浏览器验收样例无法运行；Node 样例 (run.mjs) 仍覆盖全部路径。' );
	server.close();
	process.exit( 0 );

}

function killBrowserForProfile( profileDir, pid ) {

	try { pid?.kill(); } catch {}
	if ( process.platform === 'win32' ) {

		const filter = `$_.Name -match 'chrome|msedge' -and $_.CommandLine -like '*${ path.basename( profileDir ) }*'`;
		spawnSync( 'powershell', [
			'-NoProfile', '-Command',
			`Get-CimInstance Win32_Process | Where-Object { ${ filter } } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
		], { stdio: 'ignore' } );

	}

}

async function launchBrowser() {

	const launchArgs = [
		'--headless=new',
		'--no-first-run',
		'--no-default-browser-check',
		'--enable-gpu',
		'--ignore-gpu-blocklist',
		'--enable-unsafe-webgpu',
		...( process.platform === 'win32' ? [ '--use-angle=d3d11' ] : [] ),
		'--disable-background-timer-throttling',
		'--disable-renderer-backgrounding',
		'--window-size=1280,720',
		'about:blank',
	];

	for ( const browserPath of browsers ) {

		const profileDir = fs.mkdtempSync( path.join( os.tmpdir(), 'wamr-crossy-accept-' ) );
		const debugPort = 9400 + Math.floor( Math.random() * 500 );
		const args = [
			...launchArgs.slice( 0, - 1 ),
			`--user-data-dir=${ profileDir }`,
			`--remote-debugging-port=${ debugPort }`,
			launchArgs[ launchArgs.length - 1 ],
		];
		const browserChild = spawn( browserPath, args, { stdio: 'ignore' } );

		let target = null;
		for ( let i = 0; i < 48 && ! target; i ++ ) {

			await sleep( 250 );
			target = await fetch( `http://127.0.0.1:${ debugPort }/json` )
				.then( ( r ) => r.json() )
				.then( ( pages ) => pages.find( ( p ) => p.type === 'page' && p.webSocketDebuggerUrl ) )
				.catch( () => undefined );

		}

		if ( target ) {

			console.log( `  使用浏览器: ${ browserPath } (CDP ${ debugPort })` );
			return { child: browserChild, profile: profileDir, cdpPort: debugPort, target, browserPath };

		}

		console.log( `  浏览器无 CDP 响应，尝试下一个: ${ browserPath }` );
		killBrowserForProfile( profileDir, browserChild );

	}

	throw new Error( 'No installed browser exposed a usable Chrome DevTools endpoint' );

}

let child = null;
let profile = null;
let socket = null;

try {

	const launched = await launchBrowser();
	child = launched.child;
	profile = launched.profile;
	const target = launched.target;

	socket = new WebSocket( target.webSocketDebuggerUrl );
	await new Promise( ( resolve, reject ) => {

		socket.addEventListener( 'open', resolve, { once: true } );
		socket.addEventListener( 'error', reject, { once: true } );

	} );

	let id = 0;
	const pending = new Map();
	socket.addEventListener( 'message', ( event ) => {

		const message = JSON.parse( event.data );
		if ( message.method === 'Runtime.exceptionThrown' ) {

			problems.push( message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text );

		}
		if ( message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error' ) {

			problems.push( message.params.args.map( ( a ) => a.value ?? a.description ).join( ' ' ) );

		}
		const resolve = pending.get( message.id );
		if ( resolve ) {

			pending.delete( message.id );
			resolve( message.result );

		}

	} );

	const send = ( method, params = {} ) => new Promise( ( resolve ) => {

		const messageId = ++ id;
		pending.set( messageId, resolve );
		socket.send( JSON.stringify( { id: messageId, method, params } ) );

	} );

	// Evaluate an expression that must return a JSON-serializable value.
	const evalJs = async ( expression ) => {

		const result = await send( 'Runtime.evaluate', {
			expression: `JSON.stringify(${ expression })`,
			returnByValue: true,
			awaitPromise: true,
		} );
		if ( result.exceptionDetails ) {

			throw new Error( 'page eval failed: ' + ( result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ) );

		}
		return JSON.parse( result.result.value ?? 'null' );

	};

	const waitFor = async ( label, predicate, { timeout = 12000, interval = 100 } = {} ) => {

		const started = Date.now();
		let last = null;
		while ( Date.now() - started < timeout ) {

			last = await predicate();
			if ( last ) return last;
			await sleep( interval );

		}
		throw new Error( `timed out waiting for ${ label }; last=${ JSON.stringify( last ) }` );

	};

	const pressKey = ( key ) => evalJs( `(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: ${ JSON.stringify( key ) }, bubbles: true, cancelable: true })); return true; })()` );
	const clickButton = ( buttonId ) => evalJs( `(() => { const b = document.getElementById(${ JSON.stringify( buttonId ) }); if (!b) return false; b.click(); return true; })()` );
	const snapshot = () => evalJs( 'window.__crossy.snapshot()' );
	const scoreText = () => evalJs( `document.getElementById('score').innerText` );
	const panelVisibility = () => evalJs( `getComputedStyle(document.getElementById('result-container')).visibility` );
	const loadRows = ( rows ) => evalJs( `window.__crossy.loadRows(${ JSON.stringify( rows ) })` );

	await send( 'Runtime.enable' );
	await send( 'Page.enable' );
	await send( 'Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false } );

	// ---------------------------------------------------------------- boot
	section( '0 · 页面启动与状态链挂载' );
	await send( 'Page.navigate', { url: pageUrl } );

	const portState = await waitFor( 'window.__port ready', async () => {

		const state = await evalJs( 'window.__port ?? null' );
		return state && state.ready && state.frames > 20 ? state : null;

	}, { timeout: 30000 } );
	ok( `页面在 ${ engine } 引擎下持续出帧（frames=${ portState.frames }）`, portState.frames > 20, portState.error ?? '' );

	await waitFor( 'window.__crossy hook', async () => {

		const snap = await evalJs( 'typeof window.__crossy === "object" ? window.__crossy.snapshot() : null' );
		return snap && snap.rowCount > 0 ? snap : null;

	} );

	const boot = await snapshot();
	ok( '初始局 phase=playing、分数 0、玩家 (0,0)', boot.phase === 'playing' && boot.score === 0 && boot.row === 0 && boot.tile === 0, JSON.stringify( boot ) );
	ok( '初始生成 20 行车辆数据', boot.rowCount === 20 && boot.vehicleCount > 0, `rows=${ boot.rowCount} vehicles=${ boot.vehicleCount }` );
	ok( '场景地图含 10 条起始草地 + 20 条行组 = 30 个子节点',
		await evalJs( 'window.__crossy.map.children.length' ) === 30 );
	ok( '分数 DOM 初始为 0', await scoreText() === '0' );
	ok( '结算面板初始隐藏', await panelVisibility() === 'hidden' );

	// ---------------------------------------------------------------- Path 1 (browser): real frame loop traffic
	section( '路径 1（浏览器）· 真实帧循环中的车辆循环与视图同步' );
	await loadRows( loopLaneRows( { direction: true, speed: 188, x: 430 } ) );
	await sleep( 450 );
	const rightLane = await evalJs( `(() => {
		const v = window.__crossy.game.rows[0].vehicles[0];
		return { x: v.x, viewX: v.view.position.x };
	})()` );
	ok( '向右车辆从右端外 x=430 回绕到 -420 并继续行驶（0.45s 后落在 [-420,-300]）',
		rightLane.x >= - 420 && rightLane.x <= - 300, `x=${ rightLane.x }` );
	ok( '场景车辆对象与核心坐标逐帧同步', Math.abs( rightLane.x - rightLane.viewX ) < 1e-6,
		`core=${ rightLane.x} view=${ rightLane.viewX }` );

	await loadRows( loopLaneRows( { direction: false, speed: 188, x: - 430 } ) );
	await sleep( 450 );
	const leftLane = await evalJs( `(() => {
		const v = window.__crossy.game.rows[0].vehicles[0];
		return { x: v.x, viewX: v.view.position.x };
	})()` );
	ok( '向左车辆从左端外 x=-430 回绕到 420 并继续行驶（0.45s 后落在 [300,420]）',
		leftLane.x >= 300 && leftLane.x <= 420, `x=${ leftLane.x }` );

	// Real keyboard hop on a deterministic safe board.
	await loadRows( safeBoardRows() );
	await pressKey( 'ArrowUp' );
	const afterForward = await waitFor( 'ArrowUp 完成第一跳', async () => {

		const snap = await snapshot();
		return snap.row === 1 ? snap : null;

	} );
	ok( '真实 ArrowUp 键驱动一步：row 0 -> 1', afterForward.row === 1 && afterForward.phase === 'playing' );
	ok( 'HUD 分数 DOM 变为 1（onScore -> DOM 链）', await scoreText() === '1', `score=${ await scoreText() }` );
	const playerMirrored = await evalJs( `(() => ({ y: window.__crossy.player.position.y, liveY: window.__crossy.game.live.y }))()` );
	ok( '玩家场景对象跟随核心动画位置（y=42）',
		Math.abs( playerMirrored.y - 42 ) < 1e-6 && Math.abs( playerMirrored.liveY - 42 ) < 1e-6,
		JSON.stringify( playerMirrored ) );

	// Real on-screen button: right moves tile but keeps the row score.
	await clickButton( 'right' );
	await waitFor( '#right 按钮完成右移', async () => ( await snapshot() ).tile === 1 ? true : null );
	ok( '真实 ◀/▶ 按钮（#right）驱动横向移动 tile=1', ( await snapshot() ).tile === 1 );
	ok( '横向移动不改变行数分数，分数仍为 1', await scoreText() === '1' );

	// ---------------------------------------------------------------- Path 2 (browser): crash lock
	section( '路径 2（浏览器）· 动画途中撞击 -> 立即锁定 -> 按键/按钮/队列无效' );
	await loadRows( crashMidStepRows );
	ok( '撞击场景已装载（1 条车道、杀手车在 (0,42)）', ( await snapshot() ).rowCount === 1 );

	await pressKey( 'ArrowUp' );
	const crashed = await waitFor( '撞击锁定', async () => {

		const snap = await snapshot();
		return snap.phase === 'over' ? snap : null;

	}, { timeout: 3000 } );
	ok( '真实按键后在一步动画途中触发撞击锁定', crashed.phase === 'over' );
	ok( '撞击点位于动画中途（progress 在 0.2~0.95 之间，而非完成后）',
		crashed.lastCrash?.progress > 0.2 && crashed.lastCrash.progress < 0.95,
		`progress=${ crashed.lastCrash?.progress }` );
	ok( '结算面板可见', await panelVisibility() === 'visible' );
	ok( '#final-score 停在撞击时行数 0', await evalJs( `document.getElementById('final-score').innerText` ) === '0' );
	ok( '#score 同样冻结为 0（致命跳未加分）', await scoreText() === '0' );
	ok( '锁定瞬间队列已清空', crashed.queue.length === 0 && crashed.step === null );
	const frozenY = crashed.live.y;

	// Mash every direction key and every on-screen control while locked.
	for ( const key of [ 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp' ] ) await pressKey( key );
	for ( const id of [ 'forward', 'backward', 'left', 'right', 'right' ] ) await clickButton( id );
	await sleep( 800 );

	const locked = await snapshot();
	ok( '锁定后 0.8s：phase 仍为 over', locked.phase === 'over' );
	ok( '锁定后分数不再增长（#score=0，snapshot.score=0，row=0）',
		locked.score === 0 && locked.row === 0 && ( await scoreText() ) === '0' );
	ok( '锁定后队列始终为空', locked.queue.length === 0 );
	ok( '玩家动画位置冻结在撞击点（后续帧不再推进）',
		Math.abs( locked.live.y - frozenY ) < 1e-9 && locked.live.y > 0 && locked.live.y < 42,
		`frozenY=${ frozenY } now=${ locked.live.y }` );
	ok( '结算面板保持可见（等待重开）', await panelVisibility() === 'visible' );

	await send( 'Page.captureScreenshot', { format: 'png' } )
		.then( ( shot ) => fs.writeFileSync( path.join( shotsDir, `crash-lock-${ engine }.png` ), Buffer.from( shot.data, 'base64' ) ) )
		.catch( () => {} );

	// ---------------------------------------------------------------- Path 3 (browser): real Retry
	section( '路径 3（浏览器）· 点击 Retry 真实重开 -> 旧车离场、归零、解锁、可再撞' );
	const resetReport = await evalJs( `(() => {
		const hook = window.__crossy;
		const oldRows = hook.game.rows;
		const oldRowView = oldRows[0] && oldRows[0].view;
		const oldMapChildren = hook.map.children.length;
		document.getElementById('retry').click();
		const snap = hook.snapshot();
		return {
			sameRows: hook.game.rows === oldRows,
			oldRowDetached: !!( oldRowView && oldRowView.parent === null ),
			mapChildren: hook.map.children.length,
			oldMapChildren,
			phase: snap.phase,
			score: snap.score,
			row: snap.row,
			tile: snap.tile,
			rowCount: snap.rowCount,
			panel: getComputedStyle(document.getElementById('result-container')).visibility,
			scoreText: document.getElementById('score').innerText,
		};
	})()` );
	ok( '点击 #retry 后核心行数据被替换为全新数组', resetReport.sameRows === false, JSON.stringify( resetReport ) );
	ok( '旧车道场景组已从场景图移除（oldRowView.parent === null），旧车不再渲染/碰撞',
		resetReport.oldRowDetached === true );
	ok( '场景子节点重建为 10 草地 + 20 新行 = 30（重开前为 11）',
		resetReport.mapChildren === 30 && resetReport.oldMapChildren === 11,
		`before=${ resetReport.oldMapChildren } after=${ resetReport.mapChildren }` );
	ok( '重开后 phase=playing（锁定解除）', resetReport.phase === 'playing' );
	ok( '重开后分数/位置归零（score=0,row=0,tile=0）',
		resetReport.score === 0 && resetReport.row === 0 && resetReport.tile === 0 );
	ok( '重开后生成全新 20 行', resetReport.rowCount === 20 );
	ok( '结算面板隐藏且 #score 显示 0', resetReport.panel === 'hidden' && resetReport.scoreText === '0' );

	// A4: play again on a safe board (real key), then crash again.
	await loadRows( safeBoardRows() );
	await pressKey( 'ArrowUp' );
	const replay = await waitFor( '重开后再次前进', async () => ( await snapshot() ).row === 1 ? true : null );
	ok( '重开后键盘操作恢复：ArrowUp 再次完成一跳（row=1）', replay === true );
	ok( '重开后分数重新累计为 1', await scoreText() === '1' );

	await loadRows( crashAfterScoreRows( 3 ) );
	for ( let hop = 0; hop < 3; hop ++ ) {

		await pressKey( 'ArrowUp' );
		await waitFor( `计分第 ${ hop + 1 } 跳完成`, async () => ( await snapshot() ).row === hop + 1 ? true : null, { timeout: 3000 } );
		await sleep( 60 );

	}
	ok( '重开后可累计到 3 行（分数 DOM=3）', await scoreText() === '3', `score=${ await scoreText() }` );
	await pressKey( 'ArrowUp' );
	const secondCrash = await waitFor( '重开后再次撞击锁定', async () => {

		const snap = await snapshot();
		return snap.phase === 'over' ? snap : null;

	}, { timeout: 3000 } );
	ok( '重开后可再次触发撞击锁定（A4）', secondCrash.phase === 'over' && secondCrash.crashes >= 1 );
	ok( '第二次撞击分数冻结在 3（#final-score=3）',
		await evalJs( `document.getElementById('final-score').innerText` ) === '3' && ( await scoreText() ) === '3' );

	await send( 'Page.captureScreenshot', { format: 'png' } )
		.then( ( shot ) => fs.writeFileSync( path.join( shotsDir, `restart-replay-crash-${ engine }.png` ), Buffer.from( shot.data, 'base64' ) ) )
		.catch( () => {} );

	const portStateEnd = await evalJs( 'window.__port ?? null' );
	ok( '页面全程无致命错误（__port.error 为空）', ! portStateEnd?.error, portStateEnd?.error ?? '' );

} catch ( error ) {

	failures ++;
	console.log( `\nFATAL  浏览器验收样例异常: ${ error?.stack ?? error }` );

} finally {

	try { socket?.close(); } catch {}
	server.close();
	if ( child && profile ) killBrowserForProfile( profile, child );
	else child?.kill?.();

}

console.log( `\n----------------------------------------` );
console.log( `浏览器验收结果 [${ engine }]: ${ checks - failures } 通过, ${ failures } 失败, 页面问题 ${ problems.length } 条` );
if ( problems.length ) {

	console.log( '页面控制台/异常:' );
	for ( const problem of [ ...new Set( problems ) ].slice( 0, 10 ) ) console.log( `  ! ${ String( problem ).slice( 0, 300 ) }` );

}
console.log( `截图目录: ${ path.relative( repoRoot, shotsDir ) }/` );
process.exit( failures > 0 ? 1 : 0 );
