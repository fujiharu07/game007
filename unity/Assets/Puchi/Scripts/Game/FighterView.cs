// ぷちはじき Unity 試作 — キャラ 1 体の見た目
// sim の状態（位置・向き・吹っ飛び・無敵・技）を読み、パーツごとのスプライトを動かす。
// 伸び縮み（ジャンプで縦に伸び、着地でつぶれる）・走りの傾き・吹っ飛びの回転・被弾の白い光り・残像を足す。
using Puchi.Sim;
using UnityEngine;

namespace Puchi.Game
{
    public sealed class FighterView : MonoBehaviour
    {
        public string Id { get; private set; }
        CharacterDef def;
        CharacterSprites sp;
        Transform visual, bodyPivot;
        SpriteRenderer back, spin, feet, body, face, bubble, white, shadow;
        SpriteRenderer[] all;
        SpriteRenderer aura;
        Fx fx;
        float t, squash, squashV, lean, koT;
        float faceLook;
        float afterT, trailT;
        float side;

        public static FighterView Create(Transform parent, CharacterDef def, int side, Fx fx)
        {
            var go = new GameObject("fighter_" + def.Id + "_" + side);
            go.transform.SetParent(parent, false);
            var v = go.AddComponent<FighterView>();
            v.Init(def, side, fx);
            return v;
        }

        SpriteRenderer Part(Transform parent, Sprite s, int order, Vector3 local, string name)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = local;
            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = s;
            sr.sortingOrder = order;
            sr.sharedMaterial = Mats.Lit;
            return sr;
        }

        void Init(CharacterDef d, int side, Fx fx)
        {
            def = d;
            Id = d.Id;
            this.fx = fx;
            this.side = side;
            sp = CharacterArt.Get(d);
            int o = Order.Fighter + side * 8; // 2 体が重なったときにパーツが混ざらないよう、体ごとに並び順をずらす

            shadow = Stage.Quad(transform, Tex.Glow, Vector2.zero, new Vector2(0.5f, 0.14f), new Color(0, 0, 0, 0.45f), Order.FighterBack, Mats.Unlit, "shadow");
            shadow.transform.SetParent(transform.parent, true);

            visual = new GameObject("visual").transform;
            visual.SetParent(transform, false);
            bodyPivot = new GameObject("bodyPivot").transform;
            bodyPivot.SetParent(visual, false);
            bodyPivot.localPosition = new Vector3(0, sp.BodyCenterY, 0);

            feet = Part(visual, sp.Feet, o, Vector3.zero, "feet");
            back = Part(bodyPivot, sp.Back, o + 1, new Vector3(0, -sp.BodyCenterY, 0), "back");
            spin = Part(bodyPivot, sp.BackSpin, o + 1, Vector3.zero, "spin");
            body = Part(bodyPivot, sp.Body, o + 2, Vector3.zero, "body");
            face = Part(bodyPivot, sp.Face, o + 3, Vector3.zero, "face");
            if (sp.Bubble) bubble = Part(bodyPivot, sp.Bubble, o + 4, Vector3.zero, "bubble");
            white = Part(bodyPivot, sp.Silhouette, o + 5, Vector3.zero, "white");
            white.sharedMaterial = Mats.Unlit;
            white.color = new Color(1, 1, 1, 0);
            all = visual.GetComponentsInChildren<SpriteRenderer>();
            all = System.Array.FindAll(all, r => r != aura);

            // 属性の色のほのかな光：まわりの壁や足場を自分の色で照らす
            aura = Stage.Quad(visual, Tex.Glow, new Vector2(0, sp.BodyCenterY), new Vector2(1.3f, 1.3f), Pal.Hex(d.Color, 0.18f), Order.FighterBack, Mats.Additive, "aura");
        }

        public void Kick(float amount) => squashV += amount;

        // 毎フレーム：sim の状態に合わせる。phase は "fight" など
        public void Sync(BattleState s, Fighter f, float dt)
        {
            t += dt;
            var pos = World.Pos(f.X, f.Y);
            transform.position = pos;
            float r = CharacterArt.CharSize / 2 * World.PxToUnit;

            // 影：真下の面に落とし、高いほど薄く小さく
            float gy = BattleSim.GroundBelow(f.X, f.Y - 1);
            float h = Mathf.Clamp01((gy - f.Y) / 300f);
            shadow.transform.position = World.Pos(f.X, gy, 0) + new Vector3(0, 0.01f, 0);
            shadow.transform.localScale = new Vector3(0.5f * (1 - h * 0.5f), 0.14f * (1 - h * 0.5f), 1) / Tex.Glow.bounds.size.x;
            shadow.color = new Color(0, 0, 0, 0.45f * (1 - h * 0.7f) * (f.Down ? 0 : 1));

            // 伸び縮み：ばねで 0 に戻る（squash > 0 で縦に伸びる）
            squashV += (-squash * 260f - squashV * 18f) * dt;
            squash += squashV * dt;
            float sy = 1 + squash;
            float sx = 1 - squash * 0.6f;
            var a = f.Action;
            if (a != null && a.Kind == "dash") { sx *= 1.25f; sy *= 0.85f; }

            // 走りの傾き・待機中のはずみ
            float targetLean = f.Grounded && f.Moving ? -Mathf.Sign(f.Vx) * 7f : (!f.Grounded ? -f.Vx * 0.01f : 0);
            if (a != null && a.Kind == "punch") targetLean = -f.Dir * 14f;
            lean = Mathf.Lerp(lean, targetLean, 1 - Mathf.Exp(-dt * 14));
            float bob = f.Grounded && !f.Moving ? Mathf.Sin((t + side * 0.7f) * 2.4f) * r * 0.05f : 0;
            float runHop = f.Grounded && f.Moving ? Mathf.Abs(Mathf.Sin(t * 13f)) * r * 0.12f : 0;

            visual.localScale = new Vector3(sx, sy, 1);
            visual.localRotation = Quaternion.identity;
            bodyPivot.localPosition = new Vector3(0, sp.BodyCenterY + bob + runHop, 0);
            bodyPivot.localRotation = Quaternion.Euler(0, 0, lean);
            feet.transform.localPosition = new Vector3(0, runHop * 0.3f, 0);

            // 吹っ飛び中はくるくる回る（JS 版と同じく stunT × 9 ラジアン）。倒れたら回りながら沈む
            float alpha = 1;
            if (f.Down)
            {
                koT += dt;
                alpha = Mathf.Max(0, 1 - koT / BattleSim.PhaseTime["ko"]);
                bodyPivot.localRotation = Quaternion.Euler(0, 0, (1 - alpha) * 9 * Mathf.Rad2Deg * f.Dir);
            }
            else
            {
                koT = 0;
                if (f.StunT > 0) bodyPivot.localRotation = Quaternion.Euler(0, 0, f.StunT * 9 * Mathf.Rad2Deg * f.Dir);
                else if (f.Invuln > 0 && Mathf.FloorToInt(s.Time * 16) % 2 == 0) alpha = 0.5f;
            }

            // 炎のゆれ・後光の回転・泡ののぼり
            back.transform.localPosition = new Vector3(Mathf.Sin(t * 6) * r * 0.06f, -sp.BodyCenterY, 0);
            back.transform.localScale = new Vector3(1, 1 + Mathf.Sin(t * 9) * 0.05f, 1);
            spin.transform.localRotation = Quaternion.Euler(0, 0, -t * 0.8f * Mathf.Rad2Deg);
            if (bubble)
            {
                float rise = (t * 0.6f) % 1;
                bubble.transform.localPosition = new Vector3(0.75f * r, (0.5f + rise * 0.6f) * r, 0);
                bubble.color = new Color(1, 1, 1, 1 - rise);
            }
            // 顔を向いている向きへ寄せる（JS 版の look）
            faceLook = Mathf.Lerp(faceLook, f.Down ? 0 : f.Dir, 1 - Mathf.Exp(-dt * 12));
            face.transform.localPosition = new Vector3(faceLook * r * 0.22f, 0, 0);

            foreach (var sr in all)
            {
                if (sr == white) continue;
                var c = sr.color;
                c.a = sr == bubble ? c.a * alpha : alpha;
                sr.color = c;
            }
            // 被弾した瞬間は白く光る
            white.color = new Color(1, 1, 1, Mathf.Clamp01(f.HitT / 0.18f) * 0.85f * alpha);
            aura.color = Pal.Hex(def.Color, (f.Down ? 0 : 0.16f) + (a != null && !a.Normal ? 0.35f : 0));

            // 突進中：残像と炎の尾
            if (a != null && a.Kind == "dash")
            {
                afterT -= dt;
                if (afterT <= 0)
                {
                    afterT = 0.03f;
                    var ghost = fx.Pop(sp.Silhouette, bodyPivot.position, Pal.Hex(def.Color, 0.5f), r * 3.4f, r * 3.0f, 0.22f, Mats.Additive, Order.Fighter - 1);
                    ghost.GetComponent<FxAnim>().Alpha = u => 1 - u;
                }
                trailT -= dt;
                if (trailT <= 0)
                {
                    trailT = 0.012f;
                    var p = bodyPivot.position + new Vector3(-f.Dir * r * 0.8f, Random.Range(-r, r) * 0.6f, 0);
                    fx.Emit("ember", p, new Vector3(-f.Dir * Random.Range(0.5f, 1.5f), Random.Range(-0.2f, 0.6f), 0), Random.Range(0.08f, 0.18f), Pal.Hex(Random.value < 0.5f ? "#ffb347" : "#ff5a1f"), Random.Range(0.25f, 0.45f));
                }
            }
            // ホムラッチの頭の炎から、ときどき火の粉
            if (def.Id == "fire" && !f.Down && Random.value < dt * 6)
                fx.Emit("ember", bodyPivot.position + new Vector3(Random.Range(-0.1f, 0.1f), r * 1.2f, 0), new Vector3(Random.Range(-0.1f, 0.1f), Random.Range(0.3f, 0.6f), 0), Random.Range(0.03f, 0.06f), Pal.Hex("#ffb347"), 0.6f);
            // ピカリオのまわりのきらきら
            if (def.Id == "light" && !f.Down && Random.value < dt * 4)
                fx.Emit("star", bodyPivot.position + (Vector3)(Random.insideUnitCircle * r * 1.4f), Vector3.zero, Random.Range(0.05f, 0.09f), Pal.Hex("#fff6a0"), 0.5f);
        }

        public Vector3 BodyCenter => bodyPivot.position;
        public float Radius => CharacterArt.CharSize / 2 * World.PxToUnit;

        void OnDestroy()
        {
            if (shadow) Destroy(shadow.gameObject);
        }
    }
}
