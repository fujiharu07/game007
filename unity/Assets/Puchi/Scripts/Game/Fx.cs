// ぷちはじき Unity 試作 — 演出（パーティクル・光の輪・一瞬の光・画面の揺れ）
// パーティクルは種類ごとに ParticleSystem を 1 つ持ち、Emit で 1 粒ずつ速さや色を変えて出す。
using System;
using System.Collections.Generic;
using UnityEngine;

namespace Puchi.Game
{
    public sealed class Fx : MonoBehaviour
    {
        readonly Dictionary<string, ParticleSystem> systems = new Dictionary<string, ParticleSystem>();
        System.Random rng = new System.Random(3);

        // 画面の揺れ（GameBoot がカメラの位置に足す）
        float trauma;
        public Vector3 ShakeOffset { get; private set; }

        float R(float a, float b) => a + (float)rng.NextDouble() * (b - a);

        void Awake()
        {
            Make("spark", Tex.SoftDot, Mats.Additive, gravity: 0.9f, drag: 2.5f, shrink: true, order: Order.FxTop);
            Make("glow", Tex.Glow, Mats.Additive, gravity: 0, drag: 0, shrink: false, grow: true, order: Order.Fx);
            Make("ember", Tex.SoftDot, Mats.Additive, gravity: -0.25f, drag: 1.5f, shrink: true, order: Order.Fx);
            Make("smoke", Tex.Glow, Mats.Unlit, gravity: -0.05f, drag: 3f, shrink: false, grow: true, order: Order.FxBelow);
            Make("star", Tex.Star4, Mats.Additive, gravity: 0.3f, drag: 2f, shrink: true, spin: true, order: Order.FxTop);
            Make("shard", Tex.Diamond, Mats.Unlit, gravity: 1.6f, drag: 0.5f, shrink: true, spin: true, order: Order.FxTop);
            Make("bubble", Tex.Ring, Mats.Additive, gravity: -0.4f, drag: 2f, shrink: false, order: Order.Fx);
            Make("drop", Tex.SoftDot, Mats.Unlit, gravity: 1.4f, drag: 0.6f, shrink: true, order: Order.Fx);
        }

        void Make(string key, Sprite sp, Material baseMat, float gravity, float drag, bool shrink, bool grow = false, bool spin = false, int order = 0)
        {
            var go = new GameObject("ps_" + key);
            go.transform.SetParent(transform, false);
            var ps = go.AddComponent<ParticleSystem>();
            ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
            var main = ps.main;
            main.loop = false;
            main.playOnAwake = false;
            main.simulationSpace = ParticleSystemSimulationSpace.World;
            main.gravityModifier = gravity;
            main.maxParticles = 2000;
            main.startSpeed = 0;
            var em = ps.emission;
            em.enabled = false;
            var shape = ps.shape;
            shape.enabled = false;
            if (drag > 0)
            {
                var lv = ps.limitVelocityOverLifetime;
                lv.enabled = true;
                lv.drag = drag;
                lv.multiplyDragByParticleSize = false;
                lv.multiplyDragByParticleVelocity = true;
                lv.limit = 1000;
            }
            var col = ps.colorOverLifetime;
            col.enabled = true;
            var g = new Gradient();
            g.SetKeys(new[] { new GradientColorKey(Color.white, 0), new GradientColorKey(Color.white, 1) },
                new[] { new GradientAlphaKey(1, 0), new GradientAlphaKey(1, 0.5f), new GradientAlphaKey(0, 1) });
            col.color = g;
            if (shrink || grow)
            {
                var sz = ps.sizeOverLifetime;
                sz.enabled = true;
                sz.size = new ParticleSystem.MinMaxCurve(1, grow ? AnimationCurve.EaseInOut(0, 0.6f, 1, 1.6f) : AnimationCurve.Linear(0, 1, 1, 0.1f));
            }
            if (spin)
            {
                var rot = ps.rotationOverLifetime;
                rot.enabled = true;
                rot.z = new ParticleSystem.MinMaxCurve(-6, 6);
            }
            var r = go.GetComponent<ParticleSystemRenderer>();
            var mat = new Material(baseMat) { mainTexture = sp.texture };
            r.sharedMaterial = mat;
            r.sortingOrder = order;
            r.renderMode = ParticleSystemRenderMode.Billboard;
            systems[key] = ps;
            ps.Play();
        }

        public void Emit(string key, Vector3 pos, Vector3 vel, float size, Color c, float life, float rot = 0)
        {
            var p = new ParticleSystem.EmitParams
            {
                position = pos, velocity = vel, startSize = size, startColor = c, startLifetime = life,
                rotation = rot, applyShapeToPosition = false,
            };
            systems[key].Emit(p, 1);
        }

        // 中心から放射状に散らす
        public void Burst(string key, Vector3 pos, int n, Color c, float speedMin, float speedMax, float sizeMin, float sizeMax, float life, float dirX = 0, float spread = Mathf.PI, float up = 0)
        {
            float baseAng = dirX > 0 ? 0 : dirX < 0 ? Mathf.PI : 0;
            for (int i = 0; i < n; i++)
            {
                float a = dirX == 0 ? R(0, Mathf.PI * 2) : baseAng + R(-spread, spread);
                float s = R(speedMin, speedMax);
                var v = new Vector3(Mathf.Cos(a) * s, Mathf.Sin(a) * s + up, 0);
                var col = c;
                col.a *= R(0.7f, 1);
                Emit(key, pos + (Vector3)UnityEngine.Random.insideUnitCircle * 0.03f, v, R(sizeMin, sizeMax), col, life * R(0.7f, 1.2f), R(0, 360));
            }
        }

        // 一瞬だけまわりを照らす光（加算のグロー。Bloom でにじむ）
        public void Flash(Vector3 pos, Color c, float intensity, float radius, float dur)
        {
            c.a = Mathf.Clamp01(intensity * 0.09f);
            var sr = Pop(Tex.Glow, pos, c, radius * 1.6f, radius * 2.0f, dur, Mats.Additive, Order.FxBelow);
            sr.GetComponent<FxAnim>().Alpha = u => (1 - u) * (1 - u);
        }

        // 広がって消える輪・光（スプライト 1 枚のアニメーション）
        public SpriteRenderer Pop(Sprite sp, Vector3 pos, Color c, float size0, float size1, float dur, Material mat = null, int order = Order.Fx, float spin = 0, Vector3 vel = default)
        {
            var go = new GameObject("pop");
            go.transform.SetParent(transform, false);
            go.transform.position = pos;
            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = sp;
            sr.color = c;
            sr.sortingOrder = order;
            sr.sharedMaterial = mat ? mat : Mats.Additive;
            var a = go.AddComponent<FxAnim>();
            a.Init(dur, size0, size1, c, spin, vel);
            return sr;
        }

        public void Shake(float amount) => trauma = Mathf.Min(1, trauma + amount);

        void LateUpdate()
        {
            float dt = Time.unscaledDeltaTime;
            // 揺れは trauma の 2 乗に比例させ、時間でなめらかに減らす（パーリンノイズでがたつきを自然に）
            trauma = Mathf.Max(0, trauma - dt * 1.6f);
            float s = trauma * trauma;
            float tt = Time.unscaledTime * 40;
            ShakeOffset = new Vector3((Mathf.PerlinNoise(tt, 0.3f) - 0.5f) * 0.6f * s, (Mathf.PerlinNoise(0.7f, tt) - 0.5f) * 0.6f * s, 0);
        }
    }

    // 1 枚のスプライトを、大きさ・色・回転・移動で動かして消す
    public sealed class FxAnim : MonoBehaviour
    {
        float dur, t, s0, s1, spin;
        Color c;
        Vector3 vel;
        SpriteRenderer sr;
        public Func<float, float> Alpha = u => 1 - u * u;

        public void Init(float dur, float s0, float s1, Color c, float spin, Vector3 vel)
        {
            this.dur = dur; this.s0 = s0; this.s1 = s1; this.c = c; this.spin = spin; this.vel = vel;
            sr = GetComponent<SpriteRenderer>();
            Apply(0);
        }

        void Apply(float u)
        {
            float e = 1 - (1 - u) * (1 - u); // だんだん遅く広がる
            float size = Mathf.Lerp(s0, s1, e);
            var b = sr.sprite.bounds.size;
            transform.localScale = new Vector3(size / b.x, size / b.y, 1);
            var col = c;
            col.a *= Alpha(u);
            sr.color = col;
        }

        void Update()
        {
            t += Time.deltaTime;
            float u = Mathf.Clamp01(t / dur);
            transform.position += vel * Time.deltaTime;
            transform.Rotate(0, 0, spin * Time.deltaTime);
            Apply(u);
            if (t >= dur) Destroy(gameObject);
        }
    }
}
