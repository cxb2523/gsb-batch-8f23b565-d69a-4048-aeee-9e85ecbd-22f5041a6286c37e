//------------------------------------------------------------------------------
// Constructor scope
//------------------------------------------------------------------------------

/**
 * Creates a new Door object in an empty wall-layer cell.
 *
 * @constructor
 * @extends rune.display.Graphic
 *
 * @param {number} column Cell column.
 * @param {number} row Cell row.
 * @param {string} resource Door image resource name.
 * @param {string} [orientation="vertical"] Direction of the door surface.
 *
 * @throws {RangeError} If cell coordinates or orientation are invalid.
 *
 * @class
 * @classdesc
 *
 * A fixed surface sliding toward the positive end of its cell. The normal
 * display update lifecycle advances the single opening/closing motion. World
 * collision, rays, picking, sight and movement treat the cell as passable once
 * openness reaches PASS_THRESHOLD (0.5); below it the whole cell stays fully
 * blocked. Rendering (World.castView) instead projects the leaf at its actual
 * openness-driven position and never applies the threshold. Removing or
 * disposing the door stops its motion and detaches it from the world.
 * Activation, locks and occupancy rules belong to game code.
 */
rune.raycast.Door = function(column, row, resource, orientation) {

    //--------------------------------------------------------------------------
    // Public properties
    //--------------------------------------------------------------------------

    /**
     * Surface orientation; VERTICAL lies along Y, HORIZONTAL along X.
     *
     * @type {string}
     */
    this.orientation = orientation || rune.raycast.Door.VERTICAL;
    if (this.orientation !== rune.raycast.Door.VERTICAL && this.orientation !== rune.raycast.Door.HORIZONTAL) {
        throw new RangeError("Invalid door orientation.");
    }
    if (column !== Math.floor(column) || row !== Math.floor(row) || !isFinite(column) || !isFinite(row)) {
        throw new RangeError("Door coordinates must be integer cells.");
    }

    /**
     * Opening or closing speed, in complete openings per second.
     *
     * @type {number}
     * @default 1
     */
    this.speed = 1;

    /**
     * Whether World.pick() can select the doorway, including when open.
     *
     * @type {boolean}
     */
    this.interactive = true;

    //--------------------------------------------------------------------------
    // Private properties
    //--------------------------------------------------------------------------

    /**
     * Current opening fraction, from zero (closed) to one (open).
     *
     * @type {number}
     * @private
     */
    this.m_openness = 0;

    /**
     * Target opening fraction.
     *
     * @type {number}
     * @private
     */
    this.m_target = 0;

    /**
     * The single animation controller owned by this door. Every trigger only
     * retargets this same controller; a door therefore never runs stacked
     * animations, even when open/close/toggle is invoked repeatedly within one
     * frame. The controller owns no timer, callback or World reference.
     *
     * @type {rune.raycast.Door.Motion}
     * @private
     */
    this.m_motion = new rune.raycast.Door.Motion(this);

    /**
     * Whether dispose() has run. A disposed door never advances its motion.
     *
     * @type {boolean}
     * @private
     */
    this.m_disposed = false;

    //--------------------------------------------------------------------------
    // Super call
    //--------------------------------------------------------------------------

    /**
     * Extend rune.display.Graphic. The world-space cell is one tile square.
     */
    rune.display.Graphic.call(this, column, row, 1, 1, resource);
};

//------------------------------------------------------------------------------
// Inheritance
//------------------------------------------------------------------------------

rune.raycast.Door.prototype = Object.create(rune.display.Graphic.prototype);
rune.raycast.Door.prototype.constructor = rune.raycast.Door;

//------------------------------------------------------------------------------
// Public static constants
//------------------------------------------------------------------------------

/**
 * Door surface extending along the Y axis through the cell center.
 *
 * @type {string}
 * @const
 */
rune.raycast.Door.VERTICAL = "vertical";

/**
 * Door surface extending along the X axis through the cell center.
 *
 * @type {string}
 * @const
 */
rune.raycast.Door.HORIZONTAL = "horizontal";

/**
 * Opening progress at and above which World treats the door cell as passable.
 * Progress is the openness fraction from zero (closed) to one (open):
 *   openness <  PASS_THRESHOLD -> the entire cell remains fully blocked;
 *   openness >= PASS_THRESHOLD -> the cell behaves as an ordinary empty cell.
 * The boundary is inclusive, so exactly half-open is passable. Rendering via
 * World.castView projects the moving leaf at its actual position and does not
 * consult this threshold.
 *
 * @type {number}
 * @const
 */
rune.raycast.Door.PASS_THRESHOLD = 0.5;

//------------------------------------------------------------------------------
// Internal motion controller
//------------------------------------------------------------------------------

/**
 * Advances the single opening/closing motion of one door.
 *
 * A door creates exactly one Motion instance for its lifetime. The trigger
 * methods (open, close, toggle) only change the door's m_target, so repeated
 * interaction cannot create additional animations or multiply the step. The
 * controller is driven from Door.update() through the normal display update
 * hierarchy and has no timers, registered callbacks or reference to a World.
 *
 * @constructor
 * @param {rune.raycast.Door} door Owner door.
 *
 * @class
 * @package
 * @ignore
 */
rune.raycast.Door.Motion = function(door) {

    /**
     * The door whose openness this motion advances.
     *
     * @type {rune.raycast.Door}
     * @private
     */
    this.m_door = door;

    /**
     * Whether the motion has been halted by removal or disposal.
     *
     * @type {boolean}
     * @private
     */
    this.m_stopped = false;
};

/**
 * Halts the motion at the current openness. Progress is preserved; the motion
 * does not complete toward its target.
 *
 * @returns {undefined}
 * @package
 * @ignore
 */
rune.raycast.Door.Motion.prototype.stop = function() {
    this.m_stopped = true;
};

/**
 * Re-arms the motion after the door is inserted into a display list again.
 *
 * @returns {undefined}
 * @package
 * @ignore
 */
rune.raycast.Door.Motion.prototype.resume = function() {
    this.m_stopped = false;
};

/**
 * Advances openness toward the door target by one elapsed step. Every result
 * is clamped to the inclusive [0, 1] range, so a large step or repeated
 * triggering can never push progress past either end. Closing honors the
 * door's canClose() rule; a false result pauses the closing motion without
 * changing the target.
 *
 * @param {number} step Elapsed time in milliseconds.
 *
 * @returns {undefined}
 * @package
 * @ignore
 */
rune.raycast.Door.Motion.prototype.step = function(step) {
    var door = this.m_door;
    if (this.m_stopped || door.m_disposed) {
        return;
    }

    var target = door.m_target;
    if (target === door.m_openness || (target === 0 && !door.canClose())) {
        return;
    }

    var distance = Math.max(0, door.speed) * Math.max(0, step) / 1000;
    door.m_openness = target === 1 ?
        Math.min(1, door.m_openness + distance) :
        Math.max(0, door.m_openness - distance);
};

//------------------------------------------------------------------------------
// Public getter and setter methods
//------------------------------------------------------------------------------

/**
 * Current opening fraction, from zero to one.
 *
 * @member {number} openness
 * @memberof rune.raycast.Door
 * @instance
 * @readonly
 */
Object.defineProperty(rune.raycast.Door.prototype, "openness", {
    /**
     * @this rune.raycast.Door
     * @ignore
     */
    get : function() {
        return this.m_openness;
    }
});

/**
 * Whether the entire cell is passable.
 *
 * @member {boolean} isOpen
 * @memberof rune.raycast.Door
 * @instance
 * @readonly
 */
Object.defineProperty(rune.raycast.Door.prototype, "isOpen", {
    /**
     * @this rune.raycast.Door
     * @ignore
     */
    get : function() {
        return this.m_openness === 1;
    }
});

/**
 * Whether the door has reached the passable progress threshold.
 *
 * @member {boolean} passable
 * @memberof rune.raycast.Door
 * @instance
 * @readonly
 */
Object.defineProperty(rune.raycast.Door.prototype, "passable", {
    /**
     * @this rune.raycast.Door
     * @ignore
     */
    get : function() {
        return this.m_openness >= rune.raycast.Door.PASS_THRESHOLD;
    }
});

/**
 * Whether the single motion is currently advancing toward its target. A motion
 * halted by removal or disposal, or already at its target, reports false.
 *
 * @member {boolean} animating
 * @memberof rune.raycast.Door
 * @instance
 * @readonly
 */
Object.defineProperty(rune.raycast.Door.prototype, "animating", {
    /**
     * @this rune.raycast.Door
     * @ignore
     */
    get : function() {
        return !this.m_motion.m_stopped && !this.m_disposed &&
            this.m_openness !== this.m_target;
    }
});

//------------------------------------------------------------------------------
// Public prototype methods (API)
//------------------------------------------------------------------------------

/**
 * Starts or resumes opening the door.
 *
 * @returns {undefined}
 */
rune.raycast.Door.prototype.open = function() {
    this.m_target = 1;
};

/**
 * Starts or resumes closing the door, subject to canClose().
 *
 * @returns {undefined}
 */
rune.raycast.Door.prototype.close = function() {
    this.m_target = 0;
};

/**
 * Reverses the target state, including during an opening or closing movement.
 *
 * @returns {undefined}
 */
rune.raycast.Door.prototype.toggle = function() {
    this.m_target = 1 - this.m_target;
};

/**
 * Allows closing by default. Override to check players, actors or game rules.
 * Returning false pauses closing without changing the target state.
 *
 * @returns {boolean}
 */
rune.raycast.Door.prototype.canClose = function() {
    return true;
};

//------------------------------------------------------------------------------
// Override public prototype methods (ENGINE)
//------------------------------------------------------------------------------

/**
 * Advances the door toward its target using the normal world update hierarchy.
 *
 * @param {number} step Elapsed time in milliseconds.
 *
 * @throws {RangeError} If speed or elapsed time is not finite.
 * @returns {undefined}
 * @inheritDoc
 */
rune.raycast.Door.prototype.update = function(step) {
    if (!isFinite(this.speed) || !isFinite(step)) {
        throw new RangeError("Door updates require finite speed and elapsed time.");
    }
    rune.display.Graphic.prototype.update.call(this, step);
    this.m_motion.step(step);
};

/**
 * Stops the owned motion when the door leaves its parent container. The
 * container calls fini() before clearing the parent reference, so a door
 * removed from the World freezes at its current progress instead of continuing
 * its animation through any retained reference. Re-adding the door runs
 * init(), which re-arms the same single motion.
 *
 * @returns {undefined}
 * @inheritDoc
 */
rune.raycast.Door.prototype.fini = function() {
    this.m_motion.stop();
    rune.display.DisplayObject.prototype.fini.call(this);
};

/**
 * Re-arms the single motion after the door is inserted into a display list.
 *
 * @returns {undefined}
 * @inheritDoc
 */
rune.raycast.Door.prototype.init = function() {
    this.m_motion.resume();
};

/**
 * Stops the motion and marks the door disposed before running the normal
 * display disposal chain. Disposal removes the door from its parent (and thus
 * from the World's child list), after which the door cell is immediately an
 * ordinary empty cell. The door and its motion never hold a World reference.
 *
 * @returns {undefined}
 * @inheritDoc
 */
rune.raycast.Door.prototype.dispose = function() {
    this.m_motion.stop();
    this.m_disposed = true;
    rune.display.Graphic.prototype.dispose.call(this);
};

//------------------------------------------------------------------------------
// Package prototype methods (RENDERING)
//------------------------------------------------------------------------------

/**
 * Intersects the full doorway plane, including when its door is open.
 * Used for interaction and visual projection, independently of cell collision.
 *
 * @param {number} x Ray origin in tiles.
 * @param {number} y Ray origin in tiles.
 * @param {number} dx Ray direction x.
 * @param {number} dy Ray direction y.
 *
 * @returns {number} Ray parameter, or -1 when the doorway is missed.
 * @package
 * @ignore
 */
rune.raycast.Door.prototype.getRayDistance = function(x, y, dx, dy) {
    var vertical = this.orientation === rune.raycast.Door.VERTICAL;
    var direction = vertical ? dx : dy;
    if (direction === 0) {
        return -1;
    }
    var distance = vertical ? (this.x + 0.5 - x) / direction : (this.y + 0.5 - y) / direction;
    var position = vertical ? y + dy * distance - this.y : x + dx * distance - this.x;
    return distance >= 0 && position >= 0 && position < 1 ? distance : -1;
};

/**
 * Returns the moving door texture coordinate at a world position.
 * Coordinates outside zero to one lie beyond the visible door surface.
 *
 * @param {number} x World x in tiles.
 * @param {number} y World y in tiles.
 *
 * @returns {number}
 * @package
 * @ignore
 */
rune.raycast.Door.prototype.getTextureOffset = function(x, y) {
    return (this.orientation === rune.raycast.Door.VERTICAL ? y - this.y : x - this.x) - this.m_openness;
};
