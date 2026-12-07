/** @module parser */

/** GLSL 3 preprocessor version string */
export const GLSL3 = "#version 300 es";

/**
 * Light categories handled by the loop unroller, in declaration order.
 * Each entry maps an `replaceStrings` option key to its GLSL count token and
 * the uniform arrays it references.
 *
 * @type {{option: string, token: string, lights: string, shadowMaps: string}[]}
 */
const LIGHT_CATEGORIES = [
  {
    option: "ambientLights",
    token: "NUM_AMBIENT_LIGHTS",
    lights: "uAmbientLights",
    shadowMaps: null,
  },
  {
    option: "directionalLights",
    token: "NUM_DIRECTIONAL_LIGHTS",
    lights: "uDirectionalLights",
    shadowMaps: "uDirectionalLightShadowMaps",
  },
  {
    option: "pointLights",
    token: "NUM_POINT_LIGHTS",
    lights: "uPointLights",
    shadowMaps: "uPointLightShadowMaps",
  },
  {
    option: "spotLights",
    token: "NUM_SPOT_LIGHTS",
    lights: "uSpotLights",
    shadowMaps: "uSpotLightShadowMaps",
  },
  {
    option: "areaLights",
    token: "NUM_AREA_LIGHTS",
    lights: "uAreaLights",
    shadowMaps: "uAreaLightShadowMaps",
  },
];

/**
 * Format an object of extension names as key and extension behaviosr
 * (enable/require/warn/disable) as value
 *
 * @param {object} [extensions={}]
 * @returns {string}
 */
export function formatExtensions(extensions = {}) {
  return Object.entries(extensions)
    .map(([name, behavior]) => `#extension ${name} : ${behavior}`)
    .join("\n");
}

/**
 * Format an array of define keys
 *
 * @param {string[]} [defines=[]]
 * @returns {string}
 */
export function formatDefines(defines = []) {
  return defines.map((flag) => `#define ${flag}`).join("\n");
}

/**
 * Add version string and format a list of defines for a shader source
 *
 * @param {ctx} ctx
 * @param {string} src
 * @param {string[]} [defines=[]]
 * @param {object} [extensions={}]
 * @returns {string}
 */
export function build(ctx, src, defines = [], extensions = {}) {
  return `${ctx.capabilities.isWebGL2 ? GLSL3 : ""}
${formatExtensions(extensions)}
${formatDefines(defines)}
${src}`;
}

/**
 * Monkey patch a shader string for ES300 by replacing builtin keywords and
 * un-necessary extensions, and adding the version preprocessor string
 *
 * @param {string} src
 * @param {"vertex" | "fragment"} stage
 * @returns {string}
 */
export function patchES300(src, stage = "vertex") {
  src = src
    .replace(/texture2D/g, "texture")
    .replace(/textureCube/g, "texture")
    .replace(/texture2DProj/g, "textureProj")
    .replace("mat4 transpose(mat4 m) {", "mat4 transposeOld(mat4 m) {")
    .replace("mat3 transpose(mat3 m) {", "mat3 transposeOld(mat3 m) {")
    .replace("mat4 inverse(mat4 m) {", "mat4 inverseOld(mat4 m) {");

  if (stage === "vertex") {
    if (src.startsWith("#version")) src = src.split("\n").slice(1).join("\n");
    src = src.replace(/attribute/g, "in").replace(/varying/g, "out");
  } else if (stage === "fragment") {
    src = src
      .split("\n")
      .map((line) => {
        const trimmedLine = line.trim();
        if (
          [
            "#version",
            "#extension GL_OES_standard_derivatives",
            "#extension GL_EXT_shader_texture_lod",
            "#extension GL_EXT_draw_buffers",
            "#extension GL_EXT_frag_depth",
          ].some((extension) => trimmedLine.startsWith(extension))
        ) {
          return false;
        }
        return trimmedLine.startsWith("precision ")
          ? trimmedLine.replace(
              /;/,
              `;
layout (location = 0) out vec4 outColor;
layout (location = 1) out vec4 outNormal;
layout (location = 2) out vec4 outEmissive;`,
            )
          : line;
      })
      .map((line) => line || "")
      .join("\n")
      .replace(/varying/g, "in")
      .replace(/texture2DLodEXT/g, "textureLod")
      .replace(/texture2DProjLodEXT/g, "textureProjLod")
      .replace(/textureCubeLodEXT/g, "textureLod")
      .replace(/texture2DGradEXT/g, "textureGrad")
      .replace(/texture2DProjGradEXT/g, "textureProjGrad")
      .replace(/textureCubeGradEXT/g, "textureGrad")
      .replace(/gl_FragData\[0\]/g, "outColor")
      .replace(/gl_FragColor/g, "outColor")
      .replace(/gl_FragData\[1\]/g, "outNormal")
      .replace(/gl_FragData\[2\]/g, "outEmissive");
  }

  return `${GLSL3}\n${src}`;
}

/**
 * Normalize a light option into an array of descriptors.
 *
 * Accepted inputs:
 * - a number N: N default lights that cast a shadow with full intensity
 * - an array: entries may be plain numbers (counts) or descriptors such as
 *   `{ castShadow: true, shadowIntensity: 1 }`
 * - undefined / null: no lights
 *
 * A light casts a shadow only when `castShadow` is truthy and
 * `shadowIntensity` is not explicitly 0.
 *
 * @param {number | Array<object | number> | undefined | null} value
 * @returns {{castShadow: boolean, shadowIntensity: number}[]}
 */
function normalizeLightOption(value) {
  if (value === undefined || value === null) return [];

  if (typeof value === "number") {
    return Array.from({ length: value }, () => ({
      castShadow: true,
      shadowIntensity: 1,
    }));
  }

  if (!Array.isArray(value)) return [];

  return value.map((entry) => {
    if (typeof entry === "number") {
      // A numeric entry is treated as a count of default shadow-casting lights
      return { castShadow: true, shadowIntensity: 1 };
    }

    const descriptor = entry ?? {};
    const castShadow = Boolean(descriptor.castShadow);
    // Default to full intensity whenever the property is missing so existing
    // light payloads keep their previous (fully shadowed) behaviour.
    const shadowIntensity =
      descriptor.shadowIntensity === undefined
        ? 1
        : Number(descriptor.shadowIntensity);

    return { castShadow, shadowIntensity };
  });
}

/**
 * Whether a normalized light descriptor produces a shadow map lookup.
 *
 * @param {{castShadow: boolean, shadowIntensity: number}} light
 * @returns {boolean}
 */
function lightCastsShadow(light) {
  return light.castShadow && light.shadowIntensity !== 0;
}

/**
 * Evaluate a constant GLSL preprocessor expression against a table of known
 * integer identifiers. Supports `defined(X)`, the operators used by the
 * shader chunks (`!`, `&&`, `||`, comparison and arithmetic) and parentheses.
 * Identifiers missing from the table resolve to `0`, matching the GLSL
 * behaviour for undefined macros.
 *
 * @param {string} expression
 * @param {Record<string, number>} symbols
 * @returns {boolean}
 */
function evaluatePreprocessorExpression(expression, symbols) {
  const tokens = expression
    .replace(/defined\s*\(\s*([A-Za-z_]\w*)\s*\)/g, (_match, name) =>
      symbols[name] !== undefined && symbols[name] !== 0 ? "1" : "0",
    )
    .replace(/([A-Za-z_]\w*)/g, (name) =>
      symbols[name] === undefined ? "0" : String(symbols[name]),
    )
    .match(
      /\s*(\d+(?:\.\d+)?|[()!<>]=?|==|!=|&&|\|\||[+\-*/%])\s*/g,
    )
    ?.map((token) => token.trim())
    .filter(Boolean) ?? [];

  let position = 0;

  function parseExpression() {
    let left = parseLogicalOr();
    return left;
  }

  function parseLogicalOr() {
    let left = parseLogicalAnd();
    while (tokens[position] === "||") {
      position++;
      const right = parseLogicalAnd();
      left = left || right;
    }
    return left;
  }

  function parseLogicalAnd() {
    let left = parseEquality();
    while (tokens[position] === "&&") {
      position++;
      const right = parseEquality();
      left = left && right;
    }
    return left;
  }

  function parseEquality() {
    let left = parseRelational();
    while (tokens[position] === "==" || tokens[position] === "!=") {
      const operator = tokens[position];
      position++;
      const right = parseRelational();
      left = operator === "==" ? left === right : left !== right;
    }
    return left;
  }

  function parseRelational() {
    let left = parseAdditive();
    while (["<", ">", "<=", ">="].includes(tokens[position])) {
      const operator = tokens[position];
      position++;
      const right = parseAdditive();
      left =
        operator === "<"
          ? left < right
          : operator === ">"
            ? left > right
            : operator === "<="
              ? left <= right
              : left >= right;
    }
    return left;
  }

  function parseAdditive() {
    let left = parseMultiplicative();
    while (tokens[position] === "+" || tokens[position] === "-") {
      const operator = tokens[position];
      position++;
      const right = parseMultiplicative();
      left = operator === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseMultiplicative() {
    let left = parseUnary();
    while (["*", "/", "%"].includes(tokens[position])) {
      const operator = tokens[position];
      position++;
      const right = parseUnary();
      left =
        operator === "*"
          ? left * right
          : operator === "/"
            ? left / right
            : left % right;
    }
    return left;
  }

  function parseUnary() {
    if (tokens[position] === "!") {
      position++;
      return !parseUnary();
    }
    if (tokens[position] === "-") {
      position++;
      return -parseUnary();
    }
    if (tokens[position] === "+") {
      position++;
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const token = tokens[position];
    if (token === "(") {
      position++;
      const value = parseLogicalOr();
      if (tokens[position] === ")") position++;
      return value;
    }
    position++;
    return Number.parseFloat(token);
  }

  return Boolean(parseExpression());
}

/**
 * Resolve preprocessor conditional blocks inside an unrolled loop body for a
 * single light index. Only the per-light marker (`LIGHT_0_CASTS_SHADOW`) and
 * the provided symbols are evaluated; blocks guarded by anything else are
 * kept untouched.
 *
 * @param {string} source
 * @param {number} lightIndex
 * @param {Record<string, number>} symbols
 * @returns {string}
 */
function resolveLightConditionals(source, lightIndex, symbols) {
  // Loop bodies carry a fixed LIGHT_0_CASTS_SHADOW marker; rebind it to the
  // concrete per-index symbol before evaluating the directives. Only
  // conditionals that mention the marker are resolved here — any other
  // preprocessor block in the body is passed through untouched (with balanced
  // directives) for later stages / the GLSL compiler.
  const marker = "LIGHT_0_CASTS_SHADOW";
  const indexSymbol = `LIGHT_${lightIndex}_CASTS_SHADOW`;
  const lines = source.split("\n");
  /**
   * @type {{
   *   markerBlock: boolean,
   *   parentActive: boolean,
   *   branchTaken: boolean,
   *   active: boolean
   * }[]}
   */
  const stack = [];
  /** @type {string[]} */
  const output = [];

  const isActive = () => stack.every((level) => level.active);

  for (const line of lines) {
    const trimmed = line.trim();
    const mentionsMarker = line.includes(marker);

    if (
      trimmed.startsWith("#if ") ||
      trimmed.startsWith("#ifdef") ||
      trimmed.startsWith("#ifndef")
    ) {
      if (!mentionsMarker) {
        // Unrelated conditional: keep verbatim and treat it as transparent so
        // nested marker blocks (and the matching #endif) still work.
        output.push(line);
        stack.push({
          markerBlock: false,
          parentActive: true,
          branchTaken: true,
          active: true,
        });
        continue;
      }

      let keep;
      if (trimmed.startsWith("#ifdef") || trimmed.startsWith("#ifndef")) {
        const name = trimmed
          .split(/\s+/)[1]
          .replace(marker, indexSymbol);
        const defined = symbols[name] !== undefined && symbols[name] !== 0;
        keep = trimmed.startsWith("#ifdef") ? defined : !defined;
      } else {
        const expression = trimmed
          .slice(3)
          .trim()
          .replaceAll(marker, indexSymbol);
        keep = evaluatePreprocessorExpression(expression, symbols);
      }

      const parentActive = isActive();
      stack.push({
        markerBlock: true,
        parentActive,
        branchTaken: keep,
        active: parentActive && keep,
      });
      continue;
    }

    if (trimmed.startsWith("#else") || trimmed.startsWith("#elif")) {
      const level = stack[stack.length - 1];
      if (!level.markerBlock) {
        output.push(line);
        continue;
      }
      // Marker blocks emitted by the shader templates only use plain
      // #ifdef/#ifndef + #else: the else branch is taken exactly when the
      // opening branch was not.
      const keep = !level.branchTaken;
      level.branchTaken = level.branchTaken || keep;
      level.active = level.parentActive && keep;
      continue;
    }

    if (trimmed.startsWith("#endif")) {
      const level = stack.pop();
      if (!level.markerBlock) output.push(line);
      continue;
    }

    if (isActive()) output.push(line);
  }

  return output.join("\n");
}

/**
 * Remove `#if`/`#ifdef`/`#ifndef` blocks whose condition evaluates to a
 * constant false against the given symbol table, and unwrap the kept blocks.
 * Conditions that cannot be fully resolved (unknown identifiers) are left in
 * place for the GLSL compiler to handle.
 *
 * @param {string} source
 * @param {Record<string, number>} symbols
 * @returns {string}
 */
function eliminateDeadBlocks(source, symbols) {
  const lines = source.split("\n");
  /**
   * @type {{
   *   resolvable: boolean,
   *   parentActive: boolean,
   *   branchTaken: boolean,
   *   active: boolean
   * }[]}
   */
  const stack = [];
  /** @type {string[]} */
  const output = [];

  // A line is visible only when every enclosing block is either unresolvable
  // (kept verbatim for the GLSL compiler) or currently on a taken branch.
  const isActive = () => stack.every((level) => level.active);

  const evaluateCondition = (trimmed) => {
    if (trimmed.startsWith("#ifdef") || trimmed.startsWith("#ifndef")) {
      const name = trimmed.split(/\s+/)[1];
      const defined = symbols[name] !== undefined && symbols[name] !== 0;
      return {
        resolvable: true,
        keep: trimmed.startsWith("#ifdef") ? defined : !defined,
      };
    }

    const expression = trimmed.slice(3).trim();
    const unknownIdentifier = expression
      .replace(/defined\s*\(\s*[A-Za-z_]\w*\s*\)/g, "")
      .match(/[A-Za-z_]\w*/);
    return {
      resolvable: !unknownIdentifier,
      keep: evaluatePreprocessorExpression(expression, symbols),
    };
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (
      trimmed.startsWith("#if ") ||
      trimmed.startsWith("#ifdef") ||
      trimmed.startsWith("#ifndef")
    ) {
      const { resolvable, keep } = evaluateCondition(trimmed);
      const parentActive = isActive();
      stack.push({
        resolvable,
        parentActive,
        branchTaken: keep,
        // Unresolvable blocks are kept verbatim (their condition is left for
        // the GLSL compiler to decide), so treat them as active.
        active: !resolvable || (parentActive && keep),
      });

      if (!resolvable) output.push(line);
      continue;
    }

    if (trimmed.startsWith("#else") || trimmed.startsWith("#elif")) {
      const level = stack[stack.length - 1];

      if (!level.resolvable) {
        output.push(line);
        continue;
      }

      let keep;
      if (trimmed === "#else") {
        // Plain #else is the negation of the opening branch.
        keep = !level.branchTaken;
      } else {
        const { resolvable, keep: branchKeep } = evaluateCondition(
          `#if ${trimmed.slice(5).trim()}`,
        );
        if (!resolvable) {
          // Bail out safely: hand the whole remaining block to the compiler.
          level.resolvable = false;
          level.active = true;
          output.push(line);
          continue;
        }
        // Only one branch of an #if/#elif chain may be active.
        keep = !level.branchTaken && branchKeep;
      }

      if (keep) level.branchTaken = true;
      level.active = level.parentActive && keep;
      continue;
    }

    if (trimmed.startsWith("#endif")) {
      const level = stack.pop();
      if (!level.resolvable) output.push(line);
      continue;
    }

    if (isActive()) output.push(line);
  }

  return output.join("\n");
}

/**
 * Find the matching closing brace for an opening brace at `startIndex`,
 * ignoring braces inside GLSL comments and string literals.
 *
 * @param {string} source
 * @param {number} startIndex index of the opening brace
 * @returns {number} index of the matching closing brace
 */
function findMatchingBrace(source, startIndex) {
  let depth = 0;

  for (let index = startIndex; index < source.length; index++) {
    const char = source[index];

    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) return index;
    }
  }

  return source.length - 1;
}

/**
 * Unroll loops (loops preceded by "#pragma unroll_loop") for lights and
 * replace their constant iterators.
 *
 * Light options accept numbers, descriptor arrays or a mix of both:
 *
 * ```js
 * replaceStrings(src, {
 *   directionalLights: [
 *     { castShadow: true, shadowIntensity: 1 },
 *     { castShadow: false },
 *   ],
 *   pointLights: 2, // two fully shadowed point lights
 *   spotLights: [],  // no spot lights: the whole guarded block is removed
 * });
 * ```
 *
 * Per light, `castShadow: false` (or `shadowIntensity: 0`) emits the
 * no-shadow overload, so no shadow map array index is ever referenced for a
 * light without a valid shadow map. Unrolled indices stay in lockstep with
 * the light uniform arrays (`uXxxLights[0..n-1]` and
 * `uXxxLightShadowMaps[0..n-1]`).
 *
 * @param {string} src
 * @param {object} [options={}]
 * @returns {string}
 */
export function replaceStrings(src, options = {}) {
  const categories = LIGHT_CATEGORIES.map((category) => ({
    ...category,
    entries: normalizeLightOption(options[category.option]),
  }));

  /** @type {Record<string, number>} */
  const symbols = {};

  // Pick up macros already present in the source (typically prepended by
  // build() via formatDefines): feature flags like USE_SKIN are defined as
  // bare `#define USE_SKIN` while count macros may carry a value. The dead
  // block eliminator must honour them instead of treating their blocks as
  // inactive.
  const definePattern = /^\s*#define\s+([A-Za-z_]\w*)(?:\s+(.+?))?\s*$/gm;
  let defineMatch;
  while ((defineMatch = definePattern.exec(src)) !== null) {
    const name = defineMatch[1];
    const value = defineMatch[2];
    if (value === undefined) {
      symbols[name] = 1;
    } else {
      const numeric = Number.parseFloat(value);
      symbols[name] = Number.isNaN(numeric) ? 1 : numeric;
    }
  }

  for (const category of categories) {
    symbols[category.token] = category.entries.length;
    // Per-index shadow markers are scoped to the category: the same
    // LIGHT_0_CASTS_SHADOW token is reused in every light loop but means the
    // 0th light of the loop's own category.
    category.lightSymbols = {};
    category.entries.forEach((light, index) => {
      category.lightSymbols[`LIGHT_${index}_CASTS_SHADOW`] = lightCastsShadow(
        light,
      )
        ? 1
        : 0;
    });
  }

  // 1. Substitute every light count token with its literal count so that
  //    uniform array sizes, loop bounds and #if guards all become constant.
  for (const category of categories) {
    src = src.replaceAll(category.token, String(category.entries.length));
  }

  // 2. Unroll every "#pragma unroll_loop" loop in a single scan using brace
  //    matching so loop bodies containing nested blocks are handled correctly
  //    and no orphaned braces are left behind.
  const headerPattern =
    /#pragma unroll_loop\s*?\n\s*for\s*\(int i = (\d+); i < (\d+); i\+\+\) \{/g;

  let result = "";
  let lastIndex = 0;
  /** @type {RegExpExecArray | null} */
  let headerMatch;

  while ((headerMatch = headerPattern.exec(src)) !== null) {
    const openBraceIndex = src.indexOf("{", headerMatch.index);
    const closeBraceIndex = findMatchingBrace(src, openBraceIndex);
    const body = src.slice(openBraceIndex + 1, closeBraceIndex);

    const start = Number.parseInt(headerMatch[1], 10);
    const end = Number.parseInt(headerMatch[2], 10);
    const category = categories.find((entry) => body.includes(entry.lights));

    let unrolled = "";

    for (let index = start; index < end; index++) {
      let iteration = body.replace(/\[i\]/g, `[${index}]`);

      if (category) {
        iteration = resolveLightConditionals(
          iteration,
          index,
          category.lightSymbols,
        );
      }

      unrolled += iteration;
    }

    result += src.slice(lastIndex, headerMatch.index) + unrolled;
    lastIndex = closeBraceIndex + 1;
  }

  result += src.slice(lastIndex);
  src = result;

  // 3. Drop preprocessor blocks that are now statically false (e.g. a light
  //    category with 0 lights) and clean leftover markers.
  src = eliminateDeadBlocks(src, symbols);
  src = src.replace(/^\s*#pragma unroll_loop\s*$/gm, "");

  return src;
}

/**
 * Get a formatted error pointing at the issue line
 *
 * @param {Error} error
 * @param {object} options
 * @param {string} options.vert
 * @param {string} options.frag
 * @param {number} [options.count=5]
 * @returns {string}
 */
export function getFormattedError(error, { vert, frag, count = 5 }) {
  const lines = (error.message.match(/Vertex/) ? vert : frag).split("\n");
  const lineNo = parseInt(error.message.match(/ERROR: ([\d]+):([\d]+)/)[2]);
  const startIndex = Math.max(lineNo - count, 0);
  return lines
    .slice(startIndex, Math.min(lineNo + count, lines.length - 1))
    .map((line, i) =>
      startIndex + i == lineNo - 1 ? `--> ${line}` : `    ${line}`,
    )
    .join("\n");
}
