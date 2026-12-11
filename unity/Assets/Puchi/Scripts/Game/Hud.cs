// ぷちはじき Unity 試作 — 画面の表示（上の帯・クリスタル・頭の上の札・スキルの残り時間・中央の文字）
// 日本語のフォントを同梱していないので、文字は英語（Unity 標準の LegacyRuntime フォント）で出す。
using System.Collections.Generic;
using Puchi.Sim;
using UnityEngine;
using UnityEngine.UI;

namespace Puchi.Game
{
    public sealed class Hud : MonoBehaviour
    {
        Font font;
        RectTransform canvasRt;
        Camera cam;
        public Text Center, Sub, Hint, SkillText, Banner;
        Image skillFill, skillBox, bottomBand;
        readonly Text[] names = new Text[2];
        readonly Image[][] crystals = new Image[2][];
        readonly Image[] portraits = new Image[2];
        readonly RectTransform[] tags = new RectTransform[2];
        readonly Image[][] tagCrystals = new Image[2][];
        readonly Image[] arrows = new Image[2];
        readonly List<(Text t, float life, Vector3 world, float age)> popups = new List<(Text, float, Vector3, float)>();
        float centerPunch;
        public static readonly Color Blue = Pal.Hex("#5cc8ff"), Red = Pal.Hex("#ff5a7a");

        public void Init(Camera cam, string[] labels)
        {
            this.cam = cam;
            font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            var cv = gameObject.AddComponent<Canvas>();
            cv.renderMode = RenderMode.ScreenSpaceOverlay;
            cv.sortingOrder = 10;
            var scaler = gameObject.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280, 720);
            scaler.matchWidthOrHeight = 0.5f;
            canvasRt = (RectTransform)transform;

            for (int s = 0; s < 2; s++)
            {
                bool left = s == 0;
                var panel = Box(transform, left ? new Vector2(0, 1) : new Vector2(1, 1), new Vector2(left ? 14 : -14, -10), new Vector2(560, 74), new Color(0.13f, 0.15f, 0.24f, 0.88f));
                var stripe = Box(panel, left ? new Vector2(0, 0.5f) : new Vector2(1, 0.5f), Vector2.zero, new Vector2(5, 74), left ? Blue : Red);
                portraits[s] = Box(panel, left ? new Vector2(0, 0.5f) : new Vector2(1, 0.5f), new Vector2(left ? 16 : -16, 0), new Vector2(54, 54), Color.white);
                portraits[s].preserveAspect = true;
                // 1 行目：札（YOU / CPU）と名前。2 行目：クリスタル
                var tag = Label(panel, labels[s], 15, left ? Blue : Red, left ? TextAnchor.MiddleLeft : TextAnchor.MiddleRight, left ? new Vector2(0, 1) : new Vector2(1, 1), new Vector2(left ? 80 : -80, -8), new Vector2(64, 28));
                tag.fontStyle = FontStyle.Bold;
                names[s] = Label(panel, "", 24, Color.white, left ? TextAnchor.MiddleLeft : TextAnchor.MiddleRight, left ? new Vector2(0, 1) : new Vector2(1, 1), new Vector2(left ? 146 : -146, -8), new Vector2(360, 28));
                names[s].fontStyle = FontStyle.Bold;
                crystals[s] = new Image[Characters.CrystalCount];
                for (int i = 0; i < Characters.CrystalCount; i++)
                {
                    float x = (left ? 80 : -80) + (left ? 1 : -1) * i * 30;
                    crystals[s][i] = Box(panel, left ? new Vector2(0, 0) : new Vector2(1, 0), new Vector2(x, 7), new Vector2(20, 27), Blue);
                    crystals[s][i].sprite = Tex.Diamond;
                    crystals[s][i].type = Image.Type.Filled;
                    crystals[s][i].fillMethod = Image.FillMethod.Vertical;
                }

                // 頭の上の札（YOU / CPU と小さなクリスタル、向きの三角）
                var tg = new GameObject("tag").AddComponent<RectTransform>();
                tg.SetParent(transform, false);
                tg.sizeDelta = new Vector2(80, 40);
                tags[s] = tg;
                Label(tg, s == 0 ? labels[0] : labels[1], 15, s == 0 ? Blue : Red, TextAnchor.MiddleCenter, new Vector2(0.5f, 1), new Vector2(0, -2), new Vector2(80, 20)).fontStyle = FontStyle.Bold;
                tagCrystals[s] = new Image[Characters.CrystalCount];
                for (int i = 0; i < Characters.CrystalCount; i++)
                {
                    tagCrystals[s][i] = Box(tg, new Vector2(0.5f, 0), new Vector2((i - 2) * 11, 6), new Vector2(8, 11), Blue);
                    tagCrystals[s][i].sprite = Tex.Diamond;
                }
                arrows[s] = Box(transform, new Vector2(0, 0), Vector2.zero, new Vector2(12, 12), s == 0 ? Blue : Red);
                arrows[s].sprite = Tex.Star4;
            }
            var vs = Label(transform, "VS", 26, new Color(1, 1, 1, 0.55f), TextAnchor.MiddleCenter, new Vector2(0.5f, 1), new Vector2(0, -46), new Vector2(80, 40));
            vs.fontStyle = FontStyle.Bold;

            Center = Label(transform, "", 96, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), new Vector2(0, 40), new Vector2(1200, 140));
            Center.fontStyle = FontStyle.Bold;
            Outline(Center, new Color(0.15f, 0.08f, 0.3f, 1), 4);
            Sub = Label(transform, "", 26, new Color(1, 1, 1, 0.92f), TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), new Vector2(0, -50), new Vector2(1200, 40));
            Outline(Sub, new Color(0.15f, 0.08f, 0.3f, 1), 2);
            Banner = Label(transform, "", 18, new Color(1, 1, 1, 0.8f), TextAnchor.UpperCenter, new Vector2(0.5f, 1), new Vector2(0, -92), new Vector2(900, 30));

            // 下の帯：操作の説明と、スキルの残り時間
            bottomBand = Box(transform, new Vector2(0.5f, 0), new Vector2(0, 0), new Vector2(4000, 46), new Color(0.1f, 0.11f, 0.2f, 0.85f));
            Hint = Label(transform, "A/D move   W/Space jump (x2)   S drop   J attack   E skill", 17, new Color(1, 1, 1, 0.75f), TextAnchor.MiddleLeft, new Vector2(0, 0), new Vector2(20, 23), new Vector2(900, 40));
            skillBox = Box(transform, new Vector2(1, 0), new Vector2(-14, 5), new Vector2(330, 36), new Color(0.35f, 0.2f, 0.15f, 0.9f));
            skillFill = Box(skillBox, new Vector2(0, 0.5f), Vector2.zero, new Vector2(330, 36), new Color(1f, 0.55f, 0.3f, 0.9f));
            skillFill.rectTransform.pivot = new Vector2(0, 0.5f);
            skillFill.rectTransform.anchoredPosition = Vector2.zero;
            SkillText = Label(skillBox, "", 18, Color.white, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(330, 36));
            SkillText.fontStyle = FontStyle.Bold;
        }

        static void Outline(Text t, Color c, float d)
        {
            var o = t.gameObject.AddComponent<Outline>();
            o.effectColor = c;
            o.effectDistance = new Vector2(d, -d);
            var sh = t.gameObject.AddComponent<Shadow>();
            sh.effectColor = new Color(0, 0, 0, 0.5f);
            sh.effectDistance = new Vector2(0, -d * 2);
        }

        Image Box(Component parent, Vector2 anchor, Vector2 pos, Vector2 size, Color c)
        {
            var go = new GameObject("box", typeof(RectTransform), typeof(Image));
            go.transform.SetParent(parent.transform, false);
            var rt = (RectTransform)go.transform;
            rt.anchorMin = rt.anchorMax = anchor;
            rt.pivot = anchor;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            var img = go.GetComponent<Image>();
            img.color = c;
            img.raycastTarget = false;
            return img;
        }

        Text Label(Component parent, string s, int size, Color c, TextAnchor align, Vector2 anchor, Vector2 pos, Vector2 box)
        {
            var go = new GameObject("text", typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent.transform, false);
            var rt = (RectTransform)go.transform;
            rt.anchorMin = rt.anchorMax = anchor;
            rt.pivot = anchor;
            rt.anchoredPosition = pos;
            rt.sizeDelta = box;
            var t = go.GetComponent<Text>();
            t.font = font;
            t.text = s;
            t.fontSize = size;
            t.color = c;
            t.alignment = align;
            t.horizontalOverflow = HorizontalWrapMode.Overflow;
            t.verticalOverflow = VerticalWrapMode.Overflow;
            t.raycastTarget = false;
            return t;
        }

        public void SetVisible(bool battle)
        {
            foreach (Transform c in transform)
            {
                if (c == Center.transform || c == Sub.transform || c == Banner.transform) continue;
                c.gameObject.SetActive(battle);
            }
        }

        // 見本モード（CPU 同士）では、操作の説明とスキルの表示を隠す
        public void ShowControls(bool on)
        {
            Hint.gameObject.SetActive(on);
            skillBox.gameObject.SetActive(on);
            bottomBand.gameObject.SetActive(on);
        }

        public void PunchCenter() => centerPunch = 1;

        Vector2 ToCanvas(Vector3 world)
        {
            var sp = cam.WorldToScreenPoint(world);
            RectTransformUtility.ScreenPointToLocalPointInRectangle(canvasRt, sp, null, out var lp);
            return lp;
        }

        // 当たった所に数字や「×1.2」を浮かべる
        public void Popup(Vector3 world, string s, Color c, int size, float life = 0.9f)
        {
            var t = Label(transform, s, size, c, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), ToCanvas(world), new Vector2(300, 40));
            t.fontStyle = FontStyle.Bold;
            Outline(t, new Color(0.1f, 0.05f, 0.2f, 1), 2);
            popups.Add((t, life, world, 0));
        }

        public void Sync(BattleState s, FighterView[] views, int human, float dt)
        {
            for (int i = 0; i < 2; i++)
            {
                var f = s.Sides[i].Fighter;
                var def = f.Def;
                names[i].text = def.NameEn;
                names[i].color = Pal.Lighten(Pal.Hex(def.Color), 0.15f);
                portraits[i].sprite = CharacterArt.Get(def).Portrait;
                float hp = BattleSim.MemberOf(s, f).Hp;
                for (int k = 0; k < Characters.CrystalCount; k++)
                {
                    float fill = Mathf.Clamp01(hp / BattleSim.HpPerCrystal - k);
                    crystals[i][k].fillAmount = 1;
                    crystals[i][k].color = fill >= 1 ? Blue : fill > 0 ? Color.Lerp(new Color(0.2f, 0.25f, 0.35f), Blue, 0.55f) : new Color(0.08f, 0.1f, 0.16f, 0.9f);
                    tagCrystals[i][k].color = fill >= 1 ? Blue : fill > 0 ? new Color(0.35f, 0.6f, 0.8f) : new Color(0.1f, 0.12f, 0.2f, 0.8f);
                }
                var v = views[i];
                bool show = v && !f.Down;
                tags[i].gameObject.SetActive(show);
                arrows[i].gameObject.SetActive(show);
                if (show)
                {
                    tags[i].anchoredPosition = ToCanvas(v.transform.position + new Vector3(0, v.Radius * 3.4f, 0)) + new Vector2(0, 12);
                    var ap = ToCanvas(v.BodyCenter + new Vector3(f.Dir * v.Radius * 1.75f, 0, 0));
                    arrows[i].rectTransform.anchoredPosition = ap;
                    arrows[i].rectTransform.anchorMin = arrows[i].rectTransform.anchorMax = new Vector2(0.5f, 0.5f);
                }
            }
            // スキルの残り時間（自分のキャラ）
            if (human >= 0)
            {
                var me = s.Sides[human].Fighter;
                float cd = me.SkillCd, max = me.Def.Stats.SkillCooldown;
                skillFill.rectTransform.sizeDelta = new Vector2(330 * (1 - Mathf.Clamp01(cd / max)), 36);
                SkillText.text = cd > 0 ? $"E  {SkillName(me.Def)}  {cd:F1}" : $"E  {SkillName(me.Def)}  READY";
            }
            // 浮かぶ文字
            for (int i = popups.Count - 1; i >= 0; i--)
            {
                var p = popups[i];
                p.age += dt;
                if (p.age >= p.life)
                {
                    Destroy(p.t.gameObject);
                    popups.RemoveAt(i);
                    continue;
                }
                float u = p.age / p.life;
                p.t.rectTransform.anchoredPosition = ToCanvas(p.world) + new Vector2(0, 30 + u * 50);
                p.t.transform.localScale = Vector3.one * (u < 0.12f ? Mathf.Lerp(1.8f, 1f, u / 0.12f) : 1);
                var c = p.t.color;
                c.a = u > 0.7f ? 1 - (u - 0.7f) / 0.3f : 1;
                p.t.color = c;
                popups[i] = p;
            }
            centerPunch = Mathf.Max(0, centerPunch - dt * 4);
            Center.transform.localScale = Vector3.one * (1 + centerPunch * centerPunch * 0.6f);
        }

        public static string SkillName(CharacterDef d) => d.Skill.Type switch
        {
            "dash" => "BURNING DASH",
            "ring" => "WHIRLPOOL RING",
            "spread" => "PRISM STAR",
            _ => d.Skill.Type,
        };
    }
}
