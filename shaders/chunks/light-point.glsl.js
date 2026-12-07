export default /* glsl */ `
#if NUM_POINT_LIGHTS > 0

struct PointLight {
  vec3 position;
  vec4 color;
  float range;
  bool castShadows;
  float shadowIntensity;
  float bias;
  float radius;
  vec2 shadowMapSize;
};

uniform PointLight uPointLights[NUM_POINT_LIGHTS];
uniform samplerCube uPointLightShadowMaps[NUM_POINT_LIGHTS];

// No-shadow overload: no sampler argument so unshadowed lights (or lights with
// shadowIntensity == 0) never touch the shadow cube map array.
void EvaluatePointLight(inout PBRData data, PointLight light) {
  vec3 positionToLightWorld = data.positionWorld - light.position;
  float invSqrFalloff = 1.0 / pow(light.range, 2.0);
  float attenuation = getDistanceAttenuation(positionToLightWorld, invSqrFalloff);

  Light l;
  l.l = -normalize(positionToLightWorld);
  l.color = light.color;
  l.attenuation = attenuation;
  getSurfaceShading(data, l, 1.0);
}

void EvaluatePointLight(inout PBRData data, PointLight light, samplerCube shadowMap) {
  vec3 positionToLightWorld = data.positionWorld - light.position;
  float lightDistWorld = length(positionToLightWorld);

  // shadowIntensity == 0 is handled at assembly time (no-shadow overload);
  // intermediate values blend between unshadowed and the cube map result.
  float illuminated = bool(light.castShadows)
    ? mix(
        1.0,
        getPunctualShadow(shadowMap, light.shadowMapSize, positionToLightWorld, lightDistWorld - light.bias, light.radius),
        light.shadowIntensity
      )
    : 1.0;

  if (illuminated > 0.0) {
    float invSqrFalloff = 1.0 / pow(light.range, 2.0);
    float attenuation = getDistanceAttenuation(positionToLightWorld, invSqrFalloff);

    Light l;
    l.l = -normalize(positionToLightWorld);
    l.color = light.color;
    l.attenuation = attenuation;
    getSurfaceShading(data, l, illuminated);
  }
}
#endif
`;
