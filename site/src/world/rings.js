// The ink rings of the sky backdrop (spec 2.6 step 4), as GLSL. world/sky.js includes RINGS_GLSL after COMMON and
// colours what it returns; nothing else uses it.
//
// Lines (CSS px widths, multiplied by uDpr; colours and alphas per spec 1.2):
//   horizon rule 1.25 ........................................ ink   pine 70 % / ivory-2 60 %  (drawn outward from E in the intro)
//   azimuth ticks hanging below it, every 5/15/45/90 deg,
//     6/10/14/20 px long, 1.0 px (90 deg: 1.5 px) ............ ink   pine 55 % / ivory-2 45 %; cardinals 80 % / 70 %
//   altitude ticks, 8 px across the four cardinal verticals,
//     every 10 deg from 10 to 80 ............................. ink   pine 35 % / ivory-2 25 %
//   meridian ruler (05): the equator-side vertical from the
//     horizon to uMeridian · 90 deg, 12 px ticks every 10 deg  ink   pine 55 % / ivory-2 45 %
//   celestial equator, dashed 6 on / 6 off, 1.0 px ............ sage  35 % / 35 %
//   ecliptic (calendar ring) 1.0 px + 14 px month ticks ....... moss  moss 55 % / ivory-2 32 %
//   the Sun's day arc (today's path), dotted every 8 px ....... sage  50 % / 40 %
//
// Anti-aliasing is analytic. Every line is a signed angular distance to a smooth curve divided by the length of that
// distance's screen gradient, which is computed exactly from the direction's screen derivatives (dX, dY: the change of
// the unit view direction per device px, derived from the affine ray). Angles that wrap (azimuth, right ascension) are
// differentiated analytically, never with fwidth across the wrap, so there is no seam at az 0/360 or RA 0/24 h. Dash
// and dot patterns use an integer number of periods around the circle (uEqDashN, uArcDotN), so they close seamlessly.
// None of these functions calls dFdx / dFdy, so they are safe in any control flow (sky.js evaluates a second plate for
// the misregistration inside a uniform branch).
//
// Entry point:
//   RingRay ringRay(vec3 ray, vec3 rayX, vec3 rayY)   the direction, its screen derivatives and its equatorial copy
//   vec4 ringsPlate(RingRay r, float n)               alphas for one printing plate at night amount n:
//        x = horizon rule (ink colour), y = other ink (pine / ivory-2), z = moss class, w = sage class
// Shear (02, uShear), the intro reveal of the rule (uIntro) and the meridian (uMeridian) are applied inside;
// calm, intro fade, footer and colour are applied by sky.js.

export const RINGS_GLSL = /* glsl */ `
uniform mat3 uHorToEq;         // world (horizon) → equatorial: the transpose of the eqGroup rotation
uniform float uObl;            // obliquity of the ecliptic, radians
uniform float uMonthLon[12];   // the Sun's ecliptic longitude at 00:00 UTC on the 1st of each month, radians
uniform float uSunDec;         // the Sun's declination, radians (its day arc)
uniform float uSide;           // traverse side s: +1 north (the meridian ruler stands in the south), -1 south
uniform float uMeridian;       // 0..1 meridian ruler drawn up to uMeridian · 90 deg (05)
uniform float uEqDashN;        // whole number of equator dash periods around 360 deg (one period ≈ 12 CSS px)
uniform float uArcDotN;        // whole number of day-arc dots around the Sun's parallel (one per ≈ 8 CSS px)

struct RingRay {
  vec3 d;  vec3 dX; vec3 dY;   // world unit direction and its change per device px (gl_FragCoord x, y)
  vec3 e;  vec3 eX; vec3 eY;   // the same in the equatorial frame
};

// The unit direction of an (unnormalised, screen-affine) ray and its exact screen derivatives.
RingRay ringRay(vec3 ray, vec3 rayX, vec3 rayY){
  RingRay r;
  float il = inversesqrt(dot(ray, ray));
  r.d = ray * il;
  r.dX = (rayX - r.d * dot(r.d, rayX)) * il;
  r.dY = (rayY - r.d * dot(r.d, rayY)) * il;
  r.e = uHorToEq * r.d;
  r.eX = uHorToEq * r.dX;
  r.eY = uHorToEq * r.dY;
  return r;
}

// px gradient length of asin(dot(v, n)): the screen derivative of an angular distance to a great circle.
float rgGradAsin(vec3 vX, vec3 vY, vec3 n, float s){
  return length(vec2(dot(vX, n), dot(vY, n))) * inversesqrt(max(1.0 - s * s, 1e-8));
}
// Coverage of a line whose distance is already in device px.
float rgLinePx(float px, float widthCss){ return aaLine(px, 1.0, widthCss); }
// Coverage of the interval [0, len] (device px) of a px coordinate, box-filtered over one px at both ends.
float rgSpan(float px, float len){ return clamp(px + 0.5, 0.0, 1.0) * clamp(len - px + 0.5, 0.0, 1.0); }
// px distance to the nearest multiple of 'stepRad' of an angle a (radians), given a's px gradient length g.
float rgTickPx(float a, float stepRad, float g){ return abs(fract(a / stepRad + 0.5) - 0.5) * stepRad / g; }

// --- horizon rule and azimuth ticks ---------------------------------------------------------------------------
// One 30-degree sector k (0..11) of the ruler: x = rule, y = minor ticks (5/15/45 deg), z = cardinal ticks (90 deg).
// With uShear the sector's ticks slide in azimuth (± 1.5 deg) and its line in altitude (± 0.3 deg), so the rule and
// the ticks fail to meet at the seams ("systems that disagree").
vec3 rgRulerSector(float alt, float az, float gAlt, float gAz, float k){
  float a = az + uShear * (hash11(k) - 0.5) * radians(3.0);
  float y = alt - uShear * (hash11(k + 7.0) - 0.5) * radians(0.6);
  float rule = aaLine(y, gAlt, 1.25);
  float below = -y / gAlt;                                           // device px below this sector's line
  float t5  = rgLinePx(rgTickPx(a, radians(5.0),  gAz), 1.0) * rgSpan(below, 6.0 * uDpr);
  float t15 = rgLinePx(rgTickPx(a, radians(15.0), gAz), 1.0) * rgSpan(below, 10.0 * uDpr);
  float t45 = rgLinePx(rgTickPx(a, radians(45.0), gAz), 1.0) * rgSpan(below, 14.0 * uDpr);
  float t90 = rgLinePx(rgTickPx(a, radians(90.0), gAz), 1.5) * rgSpan(below, 20.0 * uDpr);
  return vec3(rule, max(max(t5, t15), t45), t90);
}

vec3 rgRuler(float alt, float az, float gAlt, float gAz){
  float u = az / radians(30.0);
  float k = floor(u);
  vec3 r = rgRulerSector(alt, az, gAlt, gAz, k);
  if (uShear > 0.001) {
    // Anti-alias the sector seams: blend with the neighbouring sector over the one px that straddles the seam.
    float fr = u - k;
    float kn = mod(k + (fr < 0.5 ? -1.0 : 1.0) + 12.0, 12.0);
    float seamPx = min(fr, 1.0 - fr) * radians(30.0) / gAz;
    r = mix(rgRulerSector(alt, az, gAlt, gAz, kn), r, clamp(0.5 + seamPx, 0.0, 1.0));
  }
  return r;
}

// Intro: the rule draws outward from due east (090), reaching 180 deg either way at uIntro = 0.35.
float rgReveal(float az, float gAz){
  if (uIntro >= 0.35) return 1.0;
  float reach = W_PI * smoothstep(0.0, 0.35, uIntro);
  float dist = abs(mod(az - 0.5 * W_PI + W_PI, W_TAU) - W_PI);
  return clamp((reach - dist) / gAz + 0.5, 0.0, 1.0);
}

// --- altitude ticks ------------------------------------------------------------------------------------------
// 8 px ticks centred on the two cardinal vertical circles (N-S: x = 0, E-W: z = 0), every 10 deg from 10 to 80.
float rgAltTicks(RingRay r, float alt, float gAlt){
  float onAlt = rgLinePx(rgTickPx(alt, radians(10.0), gAlt), 1.0);
  float range = rgSpan((alt - radians(5.0)) / gAlt, radians(80.0) / gAlt);
  float ns = abs(asin(clamp(r.d.x, -1.0, 1.0))) / rgGradAsin(r.dX, r.dY, vec3(1.0, 0.0, 0.0), r.d.x);
  float ew = abs(asin(clamp(r.d.z, -1.0, 1.0))) / rgGradAsin(r.dX, r.dY, vec3(0.0, 0.0, 1.0), r.d.z);
  float halfLen = 4.0 * uDpr;
  float across = max(clamp(halfLen - ns + 0.5, 0.0, 1.0), clamp(halfLen - ew + 0.5, 0.0, 1.0));
  return onAlt * across * range;
}

// --- meridian ruler (05) -------------------------------------------------------------------------------------
// The vertical circle through the equator-side cardinal point (S when uSide = +1, N when -1), inked from the horizon
// up to uMeridian · 90 deg, with 12 px ticks every 10 deg on its east side (screen left when facing the equator).
float rgMeridian(RingRay r, float alt, float gAlt){
  if (uMeridian <= 0.0) return 0.0;
  float side = step(0.0, r.d.z * uSide);
  float gX = rgGradAsin(r.dX, r.dY, vec3(1.0, 0.0, 0.0), r.d.x);
  float px = asin(clamp(r.d.x, -1.0, 1.0)) / gX;                    // signed device px, + toward east
  float top = uMeridian * radians(90.0);
  float drawn = clamp(alt / gAlt + 0.5, 0.0, 1.0) * clamp((top - alt) / gAlt + 0.5, 0.0, 1.0);
  float line = rgLinePx(px, 1.0) * drawn;
  float toward = px * uSide;                                         // px toward the tick side
  float tickTop = min(top, radians(85.0));
  float ticks = rgLinePx(rgTickPx(alt, radians(10.0), gAlt), 1.0)
              * rgSpan(toward, 12.0 * uDpr)
              * rgSpan((alt - radians(5.0)) / gAlt, (tickTop - radians(5.0)) / gAlt + 0.5);
  return max(line, ticks) * side;
}

// --- celestial equator ---------------------------------------------------------------------------------------
float rgEquator(RingRay r, float gDec, float ra, float gRa){
  float line = aaLine(asin(clamp(r.e.z, -1.0, 1.0)), gDec, 1.0);
  float ph = ra * uEqDashN / W_TAU;                                  // dash periods; whole number around the circle
  float gPh = gRa * uEqDashN / W_TAU;
  float sd = abs(fract(ph + 0.25) - 0.5) - 0.25;                     // < 0 inside a dash (periods)
  return line * clamp(0.5 - sd / max(gPh, 1e-7), 0.0, 1.0);
}

// --- the Sun's day arc (its parallel of declination today), dotted ----------------------------------------------
float rgDayArc(RingRay r, float gDec, float ra, float gRa, float alt, float gAlt){
  float across = (asin(clamp(r.e.z, -1.0, 1.0)) - uSunDec) / gDec;   // device px
  float ph = ra * uArcDotN / W_TAU;
  float along = (fract(ph) - 0.5) / max(gRa * uArcDotN / W_TAU, 1e-7);
  float rd = 0.7 * uDpr;                                             // dot radius (1.4 CSS px dots)
  float dotCov = 1.0 - smoothstep(rd - 0.5, rd + 0.5, length(vec2(along, across)));
  return dotCov * clamp(alt / gAlt + 0.5, 0.0, 1.0);
}

// --- ecliptic, the calendar ring -------------------------------------------------------------------------------
// The line, plus a 14 px tick across it at the Sun's longitude on the first day of each month (no zodiac).
float rgEcliptic(RingRay r){
  float se = sin(uObl), ce = cos(uObl);
  vec3 P = vec3(0.0, -se, ce);                                       // ecliptic north pole (equatorial)
  float sb = dot(r.e, P);
  float beta = asin(clamp(sb, -1.0, 1.0));
  float gB = rgGradAsin(r.eX, r.eY, P, sb);
  float ink = aaLine(beta, gB, 1.0);
  if (abs(beta) < radians(2.0)) {
    float across = clamp(7.0 * uDpr - abs(beta) / gB + 0.5, 0.0, 1.0); // within 7 px of the line
    float m = 0.0;
    for (int k = 0; k < 12; k++) {
      float l = uMonthLon[k];
      float cl = cos(l), sl = sin(l);
      vec3 Pk = vec3(cl, sl * ce, sl * se);                          // the ecliptic point at λk
      if (dot(r.e, Pk) > 0.99) {
        vec3 Nk = vec3(-sl, cl * ce, cl * se);                       // the ecliptic's direction there
        float al = dot(r.e, Nk);
        m = max(m, aaLine(al, length(vec2(dot(r.eX, Nk), dot(r.eY, Nk))), 1.0));
      }
    }
    ink = max(ink, m * across);
  }
  return ink;
}

// --- one plate ---------------------------------------------------------------------------------------------------
// Alphas of one printing plate at night amount n (0 day .. 1 night), before calm, intro fade and footer:
//   x = horizon rule, y = other ink (ticks, meridian), z = moss class (ecliptic), w = sage class (equator, day arc).
vec4 ringsPlate(RingRay r, float n){
  vec3 d = r.d;
  float alt = asin(clamp(d.y, -1.0, 1.0));
  float gAlt = rgGradAsin(r.dX, r.dY, vec3(0.0, 1.0, 0.0), d.y);
  // azimuth from north through east, 0..2π, and its analytic px gradient (no wrap)
  float az = atan(d.x, -d.z - 1e-10);
  az = az < 0.0 ? az + W_TAU : az;
  float hz = max(d.x * d.x + d.z * d.z, 1e-10);
  float gAz = length(vec2(d.x * r.dX.z - d.z * r.dX.x, d.x * r.dY.z - d.z * r.dY.x)) / hz;
  // right ascension (equatorial longitude) and declination gradients
  vec3 e = r.e;
  float ra = atan(e.y, e.x - 1e-10);
  float hq = max(e.x * e.x + e.y * e.y, 1e-10);
  float gRa = length(vec2(e.x * r.eX.y - e.y * r.eX.x, e.x * r.eY.y - e.y * r.eY.x)) / hq;
  float gDec = rgGradAsin(r.eX, r.eY, vec3(0.0, 0.0, 1.0), e.z);

  float aboveH = clamp(alt / gAlt + 0.5, 0.0, 1.0);                   // sky lines stop at the horizon rule

  vec3 ruler = rgRuler(alt, az, gAlt, gAz);
  float ruleA = ruler.x * rgReveal(az, gAz) * mix(0.70, 0.60, n);
  float inkA = max(ruler.y * mix(0.55, 0.45, n), ruler.z * mix(0.80, 0.70, n));
  inkA = max(inkA, rgAltTicks(r, alt, gAlt) * mix(0.35, 0.25, n));
  inkA = max(inkA, rgMeridian(r, alt, gAlt) * mix(0.55, 0.45, n));

  float mossA = rgEcliptic(r) * aboveH * mix(0.55, 0.32, n);
  float sageA = max(rgEquator(r, gDec, ra, gRa) * aboveH * 0.35,
                    rgDayArc(r, gDec, ra, gRa, alt, gAlt) * mix(0.50, 0.40, n));
  return vec4(ruleA, inkA, mossA, sageA);
}
`;
