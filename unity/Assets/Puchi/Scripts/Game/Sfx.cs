// ぷちはじき Unity 試作 — 効果音（音の素材は使わず、起動時に波形を計算して AudioClip を作る）
using System;
using System.Collections.Generic;
using UnityEngine;

namespace Puchi.Game
{
    public sealed class Sfx : MonoBehaviour
    {
        const int Rate = 22050;
        readonly Dictionary<string, AudioClip> clips = new Dictionary<string, AudioClip>();
        AudioSource[] voices;
        int next;
        System.Random rng = new System.Random(1);
        public static bool Muted;

        void Awake()
        {
            voices = new AudioSource[12];
            for (int i = 0; i < voices.Length; i++)
            {
                voices[i] = gameObject.AddComponent<AudioSource>();
                voices[i].playOnAwake = false;
                voices[i].spatialBlend = 0;
            }
            Build();
        }

        public void Play(string name, float vol = 1, float pitch = 1)
        {
            if (Muted || !clips.TryGetValue(name, out var c)) return;
            var v = voices[next];
            next = (next + 1) % voices.Length;
            v.pitch = pitch * (0.96f + (float)rng.NextDouble() * 0.08f);
            v.PlayOneShot(c, vol);
        }

        delegate float Synth(float t, float u); // t: 秒、u: 0〜1 の進み

        void Make(string name, float dur, Synth f)
        {
            int n = Mathf.CeilToInt(dur * Rate);
            var data = new float[n];
            for (int i = 0; i < n; i++)
            {
                float t = i / (float)Rate;
                data[i] = Mathf.Clamp(f(t, t / dur), -1, 1);
            }
            // 頭と尻をごく短く絞って、プチッという音を消す
            int fade = Mathf.Min(n / 4, 64);
            for (int i = 0; i < fade; i++)
            {
                data[i] *= i / (float)fade;
                data[n - 1 - i] *= i / (float)fade;
            }
            var clip = AudioClip.Create(name, n, 1, Rate, false);
            clip.SetData(data, 0);
            clips[name] = clip;
        }

        float noiseState;
        float Noise() => (float)rng.NextDouble() * 2 - 1;
        // 低い方へ寄せたノイズ（1 次のローパス）
        float LowNoise(float k)
        {
            noiseState += (Noise() - noiseState) * k;
            return noiseState;
        }

        static float Sin(float ph) => Mathf.Sin(ph * Mathf.PI * 2);
        static float Square(float ph) => (ph % 1) < 0.5f ? 1 : -1;
        static float Saw(float ph) => (ph % 1) * 2 - 1;
        static float Env(float u, float attack, float pow = 2) => u < attack ? u / attack : Mathf.Pow(1 - (u - attack) / (1 - attack), pow);

        void Build()
        {
            // ジャンプ：上がる矩形波のピッ
            Make("jump", 0.12f, (t, u) => Square(t * Mathf.Lerp(380, 760, u)) * 0.16f * Env(u, 0.05f));
            Make("jump2", 0.14f, (t, u) => Square(t * Mathf.Lerp(560, 1120, u)) * 0.13f * Env(u, 0.05f) + Sin(t * 1680) * 0.05f * (1 - u));
            // 着地：低いトン
            Make("land", 0.09f, (t, u) => (Sin(t * Mathf.Lerp(140, 60, u)) * 0.5f + LowNoise(0.2f) * 0.4f) * Env(u, 0.02f, 3));
            // 通常攻撃：シュッ（ノイズ）とポン
            Make("punch", 0.12f, (t, u) => (LowNoise(0.5f) * 0.5f + Sin(t * Mathf.Lerp(300, 120, u)) * 0.4f) * Env(u, 0.03f, 2.5f));
            Make("shot", 0.18f, (t, u) => Sin(t * Mathf.Lerp(900, 300, u) + Sin(t * 30) * 0.3f) * 0.35f * Env(u, 0.05f) + Sin(t * 1800) * 0.06f * (1 - u));
            Make("beam", 0.16f, (t, u) => (Saw(t * Mathf.Lerp(1800, 600, u)) * 0.22f + Sin(t * 2400) * 0.1f) * Env(u, 0.02f, 1.5f));
            // 当たった：ドン（低い正弦＋ノイズの頭）
            Make("hit", 0.22f, (t, u) => (Sin(t * Mathf.Lerp(180, 50, Mathf.Sqrt(u))) * 0.8f + Noise() * 0.5f * Mathf.Max(0, 1 - u * 8)) * Env(u, 0.01f, 2.2f));
            Make("hitBig", 0.4f, (t, u) => (Sin(t * Mathf.Lerp(150, 35, Mathf.Sqrt(u))) * 0.9f + LowNoise(0.35f) * 0.7f * Mathf.Max(0, 1 - u * 4)) * Env(u, 0.01f, 2));
            // 相性で効いた：キラン
            Make("adv", 0.3f, (t, u) => (Sin(t * 1568) * 0.18f + Sin(t * 2093) * 0.14f * (u > 0.25f ? 1 : 0)) * Env(u, 0.02f, 1.6f));
            // 突進：ゴォッ
            Make("dash", 0.36f, (t, u) => (LowNoise(Mathf.Lerp(0.08f, 0.4f, u)) * 0.8f + Saw(t * Mathf.Lerp(80, 160, u)) * 0.12f) * Env(u, 0.15f, 1.5f));
            // 渦：うねる音
            Make("ring", 0.5f, (t, u) => (Sin(t * (300 + Sin(t * 14) * 120)) * 0.3f + LowNoise(0.15f) * 0.35f) * Env(u, 0.1f, 1.5f));
            // 星：きらきら
            Make("stars", 0.35f, (t, u) => (Sin(t * 1320 * (1 + Mathf.Floor(u * 4) * 0.25f)) * 0.2f + Square(t * 2640) * 0.04f) * Env(u, 0.02f, 1.2f));
            // 壁で跳ね返った
            Make("bounce", 0.16f, (t, u) => (Sin(t * Mathf.Lerp(220, 90, u)) * 0.6f + Noise() * 0.3f * (1 - u)) * Env(u, 0.01f, 2.5f));
            // 倒れた：下がる爆発
            Make("ko", 1.1f, (t, u) => (LowNoise(Mathf.Lerp(0.6f, 0.05f, u)) * 0.9f + Sin(t * Mathf.Lerp(200, 30, u)) * 0.6f) * Env(u, 0.01f, 1.8f));
            // カウントと開始
            Make("tick", 0.1f, (t, u) => Square(t * 880) * 0.12f * Env(u, 0.05f));
            Make("go", 0.35f, (t, u) => (Square(t * 1320) * 0.12f + Sin(t * 660) * 0.2f) * Env(u, 0.03f, 1.2f));
            // 勝ったとき：ド・ミ・ソ・ド
            Make("win", 1.0f, (t, u) =>
            {
                float[] notes = { 523.25f, 659.25f, 783.99f, 1046.5f };
                int i = Mathf.Min(3, (int)(u * 5));
                float local = (u * 5) % 1;
                return (Square(t * notes[i]) * 0.1f + Sin(t * notes[i]) * 0.18f) * (i == 3 ? Mathf.Pow(1 - Mathf.Clamp01((u - 0.6f) / 0.4f), 1.5f) : Env(local, 0.05f, 0.6f));
            });
            Make("select", 0.08f, (t, u) => Square(t * 1100) * 0.1f * Env(u, 0.05f));
        }
    }
}
