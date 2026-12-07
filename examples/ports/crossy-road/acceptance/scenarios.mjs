// Deterministic board specs shared by the Node acceptance runner (run.mjs) and
// the browser E2E sample (browser-check.mjs). They are plain row descriptors
// accepted by game-core's materializeRow; the browser harness passes them to
// window.__crossy.loadRows, so the exact same scenarios drive the real page.

import { TILE_SIZE } from '../game-core.js';

// A 20-row board whose first `clearRows` rows are empty forest (no trees) and
// whose remaining lanes carry speed-0 vehicles parked far outside the x=0
// corridor. Scripted hops along tile 0 therefore never collide, and the
// auto-addRows threshold (row > rows.length - 10) is not reached.
export function safeBoardRows( { rows = 20, clearRows = 6 } = {} ) {

	const specs = [];
	for ( let i = 1; i <= rows; i ++ ) {

		if ( i <= clearRows ) {

			specs.push( { rowIndex: i, type: 'forest', trees: [] } );

		} else {

			const truck = i % 2 === 0;
			specs.push( {
				rowIndex: i,
				type: truck ? 'truck' : 'car',
				direction: i % 2 === 0,
				speed: 0,
				vehicles: [ { initialTileIndex: - 8, color: 0x78b14b, x: - 400 } ],
			} );

		}

	}
	return specs;

}

// One stationary car centered on tile 0 of row 1 (y = 42). The first forward
// hop from the start meadow crosses the car's y-band at around progress 0.43,
// so the hit is detected mid-animation with the score still 0.
export const crashMidStepRows = [
	{
		rowIndex: 1,
		type: 'car',
		direction: true,
		speed: 0,
		vehicles: [ { initialTileIndex: 0, color: 0xa52523, x: 0 } ],
	},
];

// Three clear forest rows, then a stationary killer car on row 4, then harmless
// empty forest rows up to 20. Three completed hops bank score 3; the fourth hop
// is killed mid-animation and the score must freeze at 3.
export function crashAfterScoreRows( scoredRows = 3 ) {

	const specs = [];
	for ( let i = 1; i <= 20; i ++ ) {

		if ( i <= scoredRows ) {

			specs.push( { rowIndex: i, type: 'forest', trees: [] } );

		} else if ( i === scoredRows + 1 ) {

			specs.push( {
				rowIndex: i,
				type: 'car',
				direction: false,
				speed: 0,
				vehicles: [ { initialTileIndex: 0, color: 0xa52523, x: 0 } ],
			} );

		} else {

			specs.push( { rowIndex: i, type: 'forest', trees: [] } );

		}

	}
	return specs;

}

// A single moving lane for exact boundary/direction checks.
export function loopLaneRows( { direction = true, speed = 100, x = 400, type = 'car' } = {} ) {

	return [
		{
			rowIndex: 1,
			type,
			direction,
			speed,
			vehicles: [ { initialTileIndex: Math.round( x / TILE_SIZE ), color: 0xbdb638, x } ],
		},
	];

}
