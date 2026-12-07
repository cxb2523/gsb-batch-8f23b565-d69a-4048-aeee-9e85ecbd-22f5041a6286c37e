// Local acceptance samples for the Crossy Road state chain.
//
// Run with zero dependencies (any Node >= 18):
//   node examples/ports/crossy-road/acceptance/run.mjs
// or from the repo root:
//   npm run test:crossy
//
// It drives the SAME game-core.js that main.js uses in the browser with
// explicit frame dt and deterministic row scenarios, covering the three required
// paths (A1/A6 normal driving + vehicle loop, A2 hit lock mid-step, A3/A4
// restart reset) and the new-row collision chain (A5).

import {
	createCrossyGame,
	mulberry32,
	generateRows,
	materializeRow,
	BEGINNING_OF_ROW,
	END_OF_ROW,
	TILE_SIZE,
	STEP_TIME,
} from '../game-core.js';
import {
	safeBoardRows,
	crashMidStepRows,
	crashAfterScoreRows,
	loopLaneRows,
} from './scenarios.mjs';

let passed = 0;
let failed = 0;
const failures = [];

function check( name, condition, detail = '' ) {

	if ( condition ) {

		passed ++;
		console.log( `  ✓ ${ name }` );

	} else {

		failed ++;
		failures.push( `${ name }${ detail ? ` — ${ detail }` : '' }` );
		console.log( `  ✗ ${ name }${ detail ? `  (${ detail })` : '' }` );

	}

}

function approx( a, b, eps = 1e-6 ) {

	return Math.abs( a - b ) <= eps;

}

function section( title ) {

	console.log( `\n=== ${ title } ===` );

}

// ---------------------------------------------------------------- Path 1: normal driving + vehicle loop

function pathNormalDriving() {

	section( '路径 1 · 正常行驶：车辆按方向循环、玩家逐跳前进、新行接入' );

	// 1a. Exact wrap branch for direction = true (cars face +x in the view).
	{
		const game = createCrossyGame( { rows: loopLaneRows( { direction: true, speed: 100, x: 400 } ) } );
		const v = game.rows[ 0 ].vehicles[ 0 ];

		game.tick( 0.1 );
		check( '向右车道：帧内积分前进 400 -> 410', approx( v.x, 410 ), `x=${ v.x }` );

		game.tick( 0.2 );
		check( '向右车道：越过右端后本帧仍积分 410 -> 430', approx( v.x, 430 ), `x=${ v.x }` );

		game.tick( 0.01 );
		check( '向右车道：下一帧检测越界并回到左端 -420（保持原分支顺序）', v.x === BEGINNING_OF_ROW, `x=${ v.x }` );

		game.tick( 0.1 );
		check( '向右车道：回到左端后继续向右行驶 -420 -> -410', approx( v.x, - 410 ), `x=${ v.x }` );
	}

	// 1b. Exact wrap branch for direction = false.
	{
		const game = createCrossyGame( { rows: loopLaneRows( { direction: false, speed: 100, x: - 400 } ) } );
		const v = game.rows[ 0 ].vehicles[ 0 ];

		game.tick( 0.1 );
		check( '向左车道：帧内积分前进 -400 -> -410', approx( v.x, - 410 ), `x=${ v.x }` );

		game.tick( 0.2 );
		check( '向左车道：越过左端后本帧仍积分 -410 -> -430', approx( v.x, - 430 ), `x=${ v.x }` );

		game.tick( 0.01 );
		check( '向左车道：下一帧检测越界并回到右端 420', v.x === END_OF_ROW, `x=${ v.x }` );

		game.tick( 0.1 );
		check( '向左车道：回到右端后继续向左行驶 420 -> 410', approx( v.x, 410 ), `x=${ v.x }` );
	}

	// 1c. Long run: no NaN, bounded drift just past the band edge, wraps happen
	//     and both directions keep circulating (never disappear / stack).
	for ( const direction of [ true, false ] ) {

		const game = createCrossyGame( {
			rng: mulberry32( 11 ),
			rows: loopLaneRows( { direction, speed: 188, x: 0 } ),
		} );
		const v = game.rows[ 0 ].vehicles[ 0 ];
		let wraps = 0;
		let lastX = v.x;
		let nan = false;
		const dt = 1 / 60;

		for ( let i = 0; i < 60 * 20; i ++ ) {

			game.tick( dt );
			if ( Number.isNaN( v.x ) ) nan = true;
			if ( direction && lastX > END_OF_ROW && v.x === BEGINNING_OF_ROW ) wraps ++;
			if ( ! direction && lastX < BEGINNING_OF_ROW && v.x === END_OF_ROW ) wraps ++;
			lastX = v.x;

			const tolerance = 188 * dt + 1e-9;
			if ( v.x < BEGINNING_OF_ROW - tolerance || v.x > END_OF_ROW + tolerance ) {

				check( `循环边界（${ direction ? '右' : '左' }向）第 ${ i } 帧 x 越界`, false, `x=${ v.x }` );
				break;

			}

		}

		check( `循环行驶 20 秒无 NaN（${ direction ? '向右' : '向左' }）`, ! nan );
		check( `循环行驶 20 秒内至少完成一次边界回绕（${ direction ? '向右' : '向左' }）`, wraps >= 1, `wraps=${ wraps }` );
		check( `循环结束时车辆仍在场景数据中且 x 有限（${ direction ? '向右' : '向左' }）`, Number.isFinite( v.x ) );

	}

	// 1d. The real generator keeps producing valid lanes whose vehicles move.
	{
		const rows = generateRows( 20, mulberry32( 7 ) ).map( ( data, i ) => materializeRow( data, i + 1 ) );
		const game = createCrossyGame( { rows } );
		let lanes = 0;
		let vehiclesChecked = 0;
		let moved = 0;

		for ( const row of game.rows ) {

			if ( row.type === 'car' || row.type === 'truck' ) {

				lanes ++;
				for ( const v of row.vehicles ) {

					vehiclesChecked ++;
					const x0 = v.x;
					// One frame always changes a speed>0 vehicle: either the
					// integrate step or the boundary wrap teleport.
					game.tick( 1 / 60 );
					if ( v.x !== x0 ) moved ++;

				}

			}

		}

		check( '生成器产出车/卡车道（20 行中至少 6 条）', lanes >= 6, `lanes=${ lanes }` );
		check( '每条车道的车辆数量符合现有规则（car=3 / truck=2）', game.rows.every( ( r ) =>
			r.type === 'forest' || r.vehicles.length === ( r.type === 'car' ? 3 : 2 )
		) );
		check( `所有 ${ vehiclesChecked } 辆生成车辆在帧循环中都在行驶`, moved === vehiclesChecked, `moved=${ moved }/${ vehiclesChecked }` );

	}

	// 1e. Player hops one tile per step, score tracks committed row, and a
	//     queued chain advances one direction per STEP_TIME tick.
	{
		const scoreEvents = [];
		const game = createCrossyGame( {
			rows: safeBoardRows(),
			onScore: ( s ) => scoreEvents.push( s ),
		} );

		for ( let hop = 1; hop <= 5; hop ++ ) {

			const queued = game.enqueue( 'forward' );
			const frame = game.tick( STEP_TIME );
			const snap = game.snapshot();

			check( `第 ${ hop } 次前进入队成功`, queued === true );
			check( `第 ${ hop } 跳在 0.2s 后完成且未被撞`, frame.completed === 'forward' && ! frame.crashed,
				`completed=${ frame.completed } crashed=${ frame.crashed } phase=${ snap.phase }` );
			check( `第 ${ hop } 跳后逻辑行/分数 = ${ hop }`, snap.row === hop && snap.score === hop,
				`row=${ snap.row } score=${ snap.score }` );
			check( `第 ${ hop } 跳后队列清空`, snap.queue.length === 0 );

		}

		check( 'HUD 分数回调依次收到 0,1,2,3,4,5',
			JSON.stringify( scoreEvents ) === JSON.stringify( [ 0, 1, 2, 3, 4, 5 ] ),
			JSON.stringify( scoreEvents ) );
	}

	// 1f. Multi-move queue: three queued directions resolve one hop per tick and
	//     the final position matches calculateFinalPosition semantics.
	{
		const game = createCrossyGame( { rows: safeBoardRows() } );
		check( '连续入队 right/right/forward 均被接受',
			game.enqueue( 'right' ) && game.enqueue( 'right' ) && game.enqueue( 'forward' ) );
		check( '队列长度为 3', game.snapshot().queue.length === 3 );

		game.tick( STEP_TIME );
		check( '第一个 0.2s 只完成第一个 right（tile=1）', game.snapshot().tile === 1 && game.snapshot().queue.length === 2 );
		game.tick( STEP_TIME );
		check( '第二个 0.2s 完成第二个 right（tile=2）', game.snapshot().tile === 2 && game.snapshot().queue.length === 1 );
		const frame = game.tick( STEP_TIME );
		const snap = game.snapshot();
		check( '第三个 0.2s 完成 forward（row=1,tile=2,score=1）',
			frame.completed === 'forward' && snap.row === 1 && snap.tile === 2 && snap.score === 1,
			JSON.stringify( snap ) );
	}

	// 1g. Auto addRows once the player passes the existing batch threshold, and
	//     vehicles on a NEWLY appended row can cause a collision.
	{
		const game = createCrossyGame( { rng: mulberry32( 2024 ), rows: safeBoardRows( { clearRows: 20 } ) } );
		for ( let hop = 1; hop <= 11; hop ++ ) {

			game.enqueue( 'forward' );
			game.tick( STEP_TIME );

		}

		const snap = game.snapshot();
		check( '前进到第 11 行触发 addRows，行数 20 -> 40', snap.rowCount === 40, `rowCount=${ snap.rowCount }` );
		check( '触发后分数停在/到达 11', snap.score === 11, `score=${ snap.score }` );

		const newRows = game.rows.slice( 20 );
		check( '新增 20 行的 rowIndex 连续为 21..40',
			newRows.every( ( r, i ) => r.rowIndex === 21 + i ),
			newRows.map( ( r ) => r.rowIndex ).join( ',' ) );
		check( '新增行包含可碰撞的车/卡车道', newRows.some( ( r ) => r.type === 'car' || r.type === 'truck' ) );

		// New vehicles actually drive.
		const moving = newRows.filter( ( r ) => r.vehicles ).flatMap( ( r ) => r.vehicles );
		const before = moving.map( ( v ) => v.x );
		for ( let i = 0; i < 10; i ++ ) game.tick( 1 / 60 );
		check( '新增行车辆在帧循环中正常行驶', moving.some( ( v, i ) => v.x !== before[ i ] ) );

		// Force a deterministic overlap with the first NEW road row and hop into it.
		const targetIndex = game.rows.findIndex( ( r, i ) => i >= 20 && ( r.type === 'car' || r.type === 'truck' ) );
		const target = game.rows[ targetIndex ];
		target.speed = 0;
		target.vehicles[ 0 ].x = 0;
		const R = target.rowIndex;
		game.player.row = R - 1;
		game.player.tile = 0;
		game.queue.length = 0;
		game.step = null;
		game.phase = 'playing';
		game.live.x = 0;
		game.live.y = ( R - 1 ) * TILE_SIZE;

		check( '对新增行方向的 forward 入队合法（目标是车道而非树）', game.enqueue( 'forward' ) === true );
		const frame = game.tick( 0.1 ); // mid-hop
		check( '新增行车辆能在动画途中撞到玩家（A5）', frame.crashed === true && game.lastCrash.rowIndex === R,
			`crashed=${ frame.crashed } crashRow=${ game.lastCrash?.rowIndex } targetRow=${ R }` );
	}

}

// ---------------------------------------------------------------- Path 2: hit lock

function pathCrashLock() {

	section( '路径 2 · 撞击锁定：动画途中被撞立即锁局，队列作废，分数冻结' );

	// 2a. Mid-animation crash at score 0 with a queued second move already waiting.
	{
		const crashEvents = [];
		const game = createCrossyGame( {
			rng: mulberry32( 3 ),
			rows: crashMidStepRows,
			onCrash: ( info ) => crashEvents.push( info ),
		} );

		check( '撞击前处于 playing', game.snapshot().phase === 'playing' );
		check( '第一个 forward 入队', game.enqueue( 'forward' ) === true );
		check( '动画途中再入队一个 forward（模拟连按/队列积压）', game.enqueue( 'forward' ) === true );
		check( '队列中有 2 个移动', game.snapshot().queue.length === 2 );

		const frame = game.tick( 0.1 ); // progress = 0.5, player live y = 21
		const snap = game.snapshot();

		check( '0.1s（半程）帧检测到碰撞', frame.crashed === true, JSON.stringify( snap.lastCrash ) );
		check( '碰撞发生在动画中途（progress≈0.5）', approx( snap.lastCrash.progress, 0.5, 1e-9 ),
			`progress=${ snap.lastCrash?.progress }` );
		check( '立即锁定：phase = over', snap.phase === 'over' );
		check( '在途步骤被取消（step=null）', snap.step === null );
		check( '队列中的移动全部作废（queue=[]）', snap.queue.length === 0 );
		check( '致命跳未完成：逻辑行仍为 0', snap.row === 0 );
		check( '分数停在撞击时行数 = 0', snap.score === 0 && game.lastCrash.score === 0 );
		check( 'onCrash 回调恰好触发一次', crashEvents.length === 1 && crashEvents[ 0 ].score === 0 );
		check( '玩家位置停在撞击时的动画坐标 (0,21)',
			approx( snap.live.x, 0 ) && approx( snap.live.y, 21 ),
			`live=(${ snap.live.x },${ snap.live.y })` );

		// 2b. All later input is ignored; long running frames cannot finish the hop or add score.
		const frozenLiveY = game.snapshot().live.y;
		for ( const dir of [ 'forward', 'backward', 'left', 'right' ] ) {

			check( `锁定后按 ${ dir } 被忽略`, game.enqueue( dir ) === false );

		}
		check( '锁定后入队仍为空', game.snapshot().queue.length === 0 );

		for ( let i = 0; i < 300; i ++ ) game.tick( 1 / 60 ); // 5 simulated seconds
		const after = game.snapshot();

		check( '锁定 5 秒后仍为 over', after.phase === 'over' );
		check( '锁定后分数始终为 0（不再加分）', after.score === 0 );
		check( '锁定后逻辑行始终为 0', after.row === 0 );
		check( '玩家动画位置冻结在撞击点', approx( after.live.y, frozenLiveY ) && approx( after.live.y, 21 ),
			`y=${ after.live.y }` );
		check( '锁定期间碰撞回调没有重复触发', crashEvents.length === 1 );
	}

	// 2c. Non-zero frozen score: bank three rows, die on the fourth hop.
	{
		const game = createCrossyGame( { rows: crashAfterScoreRows( 3 ) } );

		for ( let hop = 1; hop <= 3; hop ++ ) {

			game.enqueue( 'forward' );
			const frame = game.tick( STEP_TIME );
			check( `计分阶段第 ${ hop } 跳正常完成`, frame.completed === 'forward' && ! frame.crashed );

		}
		check( '撞击前分数为 3', game.snapshot().score === 3 );

		game.enqueue( 'forward' );
		const frame = game.tick( 0.1 );
		const snap = game.snapshot();

		check( '第 4 跳动画途中被撞', frame.crashed === true && snap.phase === 'over' );
		check( '分数冻结在撞击时的行数 3（致命跳不加分）', snap.score === 3 && game.lastCrash.score === 3,
			`score=${ snap.score } crashScore=${ game.lastCrash?.score }` );
		check( '最终面板分数应读取冻结分 3', String( game.lastCrash.score ) === '3' );

		game.enqueue( 'forward' );
		for ( let i = 0; i < 60; i ++ ) game.tick( 1 / 60 );
		check( '撞击后继续 tick 一分钟模拟时间，分数仍为 3', game.snapshot().score === 3 );
	}

	// 2d. Collision uses the live interpolated position, not the committed row:
	//     at progress 0.5 from row 0 the committed row is 0 (which has no lane),
	//     yet the row-1 vehicle at y=42 overlaps the animated player at y=21.
	{
		const game = createCrossyGame( { rows: crashMidStepRows } );
		game.enqueue( 'forward' );
		game.tick( 0.1 );
		check( '活位置碰撞：旧的“只查 currentRow-1”逻辑在该帧查不到任何行，新链必须判撞',
			game.phase === 'over' && game.lastCrash.rowIndex === 1 );
	}

}

// ---------------------------------------------------------------- Path 3: restart reset

function pathRestartReset() {

	section( '路径 3 · 重开复位：清空旧行/旧车、从零开始、旧车不再碰撞、锁定解除' );

	// 3a. Crash a game, capture the old board, then run the same reset() the
	//     Retry button calls.
	const game = createCrossyGame( { rng: mulberry32( 2024 ), rows: crashMidStepRows } );
	game.enqueue( 'forward' );
	game.tick( 0.1 );
	check( '前置：游戏已撞击锁定', game.phase === 'over' );

	const oldRows = game.rows;
	const oldKiller = oldRows[ 0 ].vehicles[ 0 ];
	const oldCrashInfo = { ...game.lastCrash };

	const returned = game.reset(); // Retry button path (no injected rows -> fresh generation)
	const snap = game.snapshot();

	check( 'reset 返回同一个游戏链', returned === game );
	check( '重开后 phase 恢复 playing（锁定解除）', snap.phase === 'playing' );
	check( '重开后分数归零', snap.score === 0 );
	check( '重开后玩家逻辑位置回到 (row=0,tile=0)', snap.row === 0 && snap.tile === 0 );
	check( '重开后动画活位置归零', approx( snap.live.x, 0 ) && approx( snap.live.y, 0 ) && snap.live.progress === 0 );
	check( '重开后队列清空', snap.queue.length === 0 && snap.step === null );
	check( '重开后撞击计数/记录清零', snap.crashes === 0 && snap.lastCrash === null );
	check( '重开生成全新的 20 行数据', snap.rowCount === 20 && game.rows !== oldRows );
	check( '新行对象与旧行对象完全不同', game.rows.every( ( row, i ) => row !== oldRows[ i ] ) );
	check( '旧杀手车辆不在新行数据中（碰撞遍历不到）',
		! game.rows.some( ( row ) => row.vehicles?.includes( oldKiller ) ) );
	check( '旧撞击记录属于上一局（保留的证据不影响新链）', oldCrashInfo.score === 0 && oldCrashInfo.rowIndex === 1 );

	// 3b. Old vehicles cannot trigger collisions after reset: run frames with the
	//     player hopping on the fresh board and confirm the chain only sees new rows.
	{
		let crashedOnOld = false;
		for ( let hop = 0; hop < 3; hop ++ ) {

			game.enqueue( 'forward' );
			// 12 frames of ~0.02s: the 0.2s hop completes around frame 10 and
			// collision is evaluated at every intermediate live pose.
			for ( let i = 0; i < 12; i ++ ) game.tick( 0.02 );
			if ( game.phase === 'over' ) {

				// A crash on the freshly generated board is allowed; it must always
				// reference a row object from the NEW array.
				const crashRowIndex = game.lastCrash.rowIndex;
				const crashRow = game.rows[ crashRowIndex - 1 ];
				if ( ! crashRow || crashRow.vehicles?.includes( oldKiller ) ) crashedOnOld = true;
				break;

			}

		}
		check( '重开后的行驶/碰撞只引用新局行数据（旧车不可能触发）', ! crashedOnOld );
	}

	// 3c. Lock is actually released: a plain reset (the Retry path) makes input
	//     accepted again.
	{
		game.reset();
		check( '重开后 phase 恢复 playing', game.snapshot().phase === 'playing' );
		check( '重开后方向输入重新生效（enqueue 返回 true）', game.enqueue( 'forward' ) === true );
		check( '新队列已入队', game.snapshot().queue.length === 1 );
		game.reset(); // clear that queued hop for the next sub-scenario
	}

	// 3d. A reset board can crash AGAIN (A4), proving the full chain is alive
	//     after restart — using the same deterministic killer scenario through
	//     the reset({rows}) seam that the browser loadRows hook uses.
	{
		game.reset( { rows: crashMidStepRows } );
		check( '重新武装确定性撞击场景后为 playing', game.phase === 'playing' && game.crashes === 0 );
		game.enqueue( 'forward' );
		const frame = game.tick( 0.1 );
		const snap2 = game.snapshot();
		check( '重开后可再次触发撞击锁定（A4）', frame.crashed === true && snap2.phase === 'over' && snap2.crashes === 1 );
		check( '再次撞击分数仍冻结为 0', snap2.score === 0 );

		// And one more plain reset restores operability once more.
		game.reset();
		check( '第二次重开再次解除锁定', game.phase === 'playing' && game.enqueue( 'left' ) === true );
	}

}

// ---------------------------------------------------------------- runner

function main() {

	console.log( 'Crossy Road 状态链验收样例（Node · 零依赖）' );
	console.log( `game-core: examples/ports/crossy-road/game-core.js` );

	pathNormalDriving();
	pathCrashLock();
	pathRestartReset();

	console.log( `\n----------------------------------------` );
	console.log( `结果: ${ passed } 通过, ${ failed } 失败` );

	if ( failed > 0 ) {

		console.log( '\n失败项:' );
		for ( const f of failures ) console.log( `  - ${ f }` );
		process.exitCode = 1;

	} else {

		console.log( '全部验收路径通过：正常行驶 / 撞击锁定 / 重开复位。' );

	}

}

main();
