/**
 * @file Bomb system: tick fuses and resolve chain explosions in one frame.
 *
 * The chain is a FIFO queue drained by a single while loop inside this system
 * call. Exploding a bomb produces fire; that fire may queue the next bomb; the
 * loop continues until the queue is empty. No next-frame timer is involved.
 */
bombking.systems.bomb = function( dt ) {

	const bombs = b8.ECS.query( 'Bomb' );

	// Fuses tick down first. Any bomb that reaches zero joins a chain.
	const ready = [];

	for ( const bombId of bombs ) {

		const bomb = b8.ECS.getComponent( bombId, 'Bomb' );
		if ( !bomb ) continue;

		// Already queued by another explosion this frame.
		if ( bomb.exploding || bomb.exploded ) continue;

		// Unlit bombs never count down.
		if ( bomb.fuseTime === false ) continue;

		bomb.fuseTime -= dt;

		if ( bomb.fuseTime <= 0 ) {
			bomb.fuseTime = 0;
			ready.push( bombId );
		}

	}

	if ( ready.length === 0 ) return;

	bombking.startChain();

	for ( const bombId of ready ) bombking.detonate( bombId, 0 );

	bombking.resolveChain();

};
