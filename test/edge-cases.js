import { replaceStrings, build, patchES300, GLSL3 } from "../parser.js";
import standardVert from "../shaders/pipeline/standard.vert.js";
import standardFrag from "../shaders/pipeline/standard.frag.js";

const ctx2 = { capabilities: { isWebGL2: true } };
const ctx1 = { capabilities: { isWebGL2: false } };

function check(name, cond) {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}`);
  if (!cond) process.exitCode = 1;
}

// 1. WebGL1 build has no version string and keeps texture2D
const gl1 = build(ctx1, standardFrag);
check("webgl1 build has no #version", !gl1.startsWith(GLSL3));
const gl1Out = replaceStrings(gl1, { directionalLights: 2 });
check("webgl1 unrolled index 0", gl1Out.includes("uDirectionalLights[0]"));
check("webgl1 unrolled index 1", gl1Out.includes("uDirectionalLights[1]"));

// 2. Empty options no crash
const empty = replaceStrings(build(ctx2, standardFrag), {});
check("empty options no evaluators", !/Evaluate(Point|Spot|Area|Ambient|Directional)Light/.test(empty));

// 3. No options at all
const none = replaceStrings(build(ctx2, standardFrag));
check("no options works", none.includes("void main()"));

// 4. Numeric option (README style) -> fully shadowed
const numeric = replaceStrings(build(ctx2, standardFrag), { pointLights: 2 });
check(
  "numeric count emits shadowed calls",
  numeric.includes("EvaluatePointLight(data, uPointLights[0], uPointLightShadowMaps[0])") &&
    numeric.includes("EvaluatePointLight(data, uPointLights[1], uPointLightShadowMaps[1])"),
);

// 5. patchES300 vertex stage with instancing + skin defines
const vert = patchES300(
  replaceStrings(
    build(ctx2, standardVert, ["USE_INSTANCED_ROTATION", "USE_SKIN", "USE_NORMALS"]),
    {},
  ),
  "vertex",
);
check(
  "vert ES300 converts attribute/varying keywords",
  !vert.includes("attribute ") && !vert.includes("varying "),
);
check(
  "vert ES300 keeps instanced rotation and skin attributes",
  vert.includes("aRotation;") && vert.includes("aJoint;"),
);
check("vert keeps quatToMat4", vert.includes("mat4 quatToMat4(vec4 q)"));

// 6. All five light categories at once, mixed shadow flags
const all = replaceStrings(build(ctx2, standardFrag), {
  ambientLights: [{}],
  directionalLights: [{ castShadow: false }, { castShadow: true }],
  pointLights: [{ castShadow: true }],
  spotLights: [{ castShadow: false }],
  areaLights: [{ castShadow: true }],
});
check("all categories present",
  all.includes("EvaluateAmbientLight(data, uAmbientLights[0]") &&
  all.includes("EvaluateDirectionalLight(data, uDirectionalLights[0]);") &&
  all.includes("uDirectionalLightShadowMaps[1]") &&
  all.includes("uPointLightShadowMaps[0]") &&
  all.includes("EvaluateSpotLight(data, uSpotLights[0]);") &&
  all.includes("uAreaLightShadowMaps[0]"));

// 7. spot shadowIntensity 0 -> no sampler
const spot = replaceStrings(build(ctx2, standardFrag), {
  spotLights: [{ castShadow: true, shadowIntensity: 0 }],
});
check("spot intensity 0 uses no-shadow overload",
  spot.includes("EvaluateSpotLight(data, uSpotLights[0]);") &&
  !spot.includes("uSpotLightShadowMaps[0]"));

// 8. area light no-shadow overload signature
const area = replaceStrings(build(ctx2, standardFrag), {
  areaLights: [{ castShadow: false }],
});
check("area no-shadow overload call",
  area.includes("EvaluateAreaLight(data, uAreaLights[0], data.ao);"));

// 9. counts substituted in struct/uniform declarations too
const decl = replaceStrings(build(ctx2, standardFrag), { directionalLights: 3 });
check("uniform array sized 3", decl.includes("uniform DirectionalLight uDirectionalLights[3];"));
check("shadow array sized 3", decl.includes("uniform sampler2D uDirectionalLightShadowMaps[3];"));

// 10. brace balance across a fully-loaded shader
const heavy = patchES300(
  replaceStrings(build(ctx2, standardFrag), {
    directionalLights: [{ castShadow: true }, { castShadow: false }, { castShadow: true }],
    pointLights: [{ castShadow: true }, { castShadow: false }],
    spotLights: [{ castShadow: true }],
    areaLights: [{ castShadow: false }],
    ambientLights: [{}, {}],
  }),
  "fragment",
);
check("brace balance heavy", (heavy.match(/{/g) || []).length === (heavy.match(/}/g) || []).length);
const ifs = (heavy.match(/^\s*#(if|ifdef|ifndef)\b/gm) || []).length;
const endifs = (heavy.match(/^\s*#endif/gm) || []).length;
check("directive balance heavy", ifs === endifs);
