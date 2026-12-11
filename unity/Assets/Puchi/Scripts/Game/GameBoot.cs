// ぷちはじき Unity 試作 — 起動と試合の進行
// シーンには GameBoot だけを置き、カメラ・ライト・ポストエフェクト・ステージ・UI はここで作る。
// sim は 1/60 秒の固定刻みで進め、描画はフレームごとに sim の状態へ合わせる。
// ヒットストップ（当たった瞬間に止める）とスローモーション（倒したとき）は、sim を進める速さを変えて作る。
//
// URL（WebGL）または起動引数で動きを変えられる：
//   ?auto=1        CPU 同士で戦い続ける（見本・スクリーンショット用）
//   ?p=fire&c=water 自分（左）と相手（右）のキャラ。fire / water / light
//   ?seed=7        CPU の乱数
//   ?gallery=1     選択画面で 3 体を同じ大きさ・明るさで並べ、文字を出さない（JS 版との見比べ用）
//   ?debug=1       0.25 秒ごとに 2 体の位置をログへ出す（自動テストの操作スクリプトが相手を追うため）
using System.Collections.Generic;
using Puchi.Sim;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Puchi.Game
{
    public sealed class GameBoot : MonoBehaviour
    {
        enum Mode { Select, Battle, Result }

        Camera cam;
        Fx fx;
        Sfx sfx;
        Hud hud;
        Transform stageRoot, actors;
        List<SpriteRenderer> lamps;
        Light2D globalLight;
        Mode mode;

        BattleState state;
        readonly FighterView[] views = new FighterView[2];
        CpuController[] cpus = new CpuController[2];
        bool auto, debug, gallery;
        float debugT;
        int human = 0;
        string pickP, pickC;
        uint seed = 7;
        int selIndex;
        readonly List<SpriteRenderer> selectArt = new List<SpriteRenderer>();
        float acc, freeze, slowT, resultT, zoom, zoomTarget;
        Vector3 zoomFocus;
        int lastCount = -1;
        bool latchJump, latchSkill;
        readonly Dictionary<int, GameObject> projViews = new Dictionary<int, GameObject>();
        LineRenderer beamGlow, beamCore;
        Vector3 camBase;
        float camSize;
        int matchNo;

        void Start()
        {
            Application.targetFrameRate = 60;
            ReadArgs();
            SetupCamera();
            fx = new GameObject("Fx").AddComponent<Fx>();
            sfx = new GameObject("Sfx").AddComponent<Sfx>();
            stageRoot = new GameObject("Stage").transform;
            lamps = Stage.Build(stageRoot);
            actors = new GameObject("Actors").transform;
            hud = new GameObject("Hud").AddComponent<Hud>();
            hud.Init(cam, new[] { auto ? "CPU 1" : "YOU", auto ? "CPU 2" : "CPU" });
            beamGlow = MakeLine("beamGlow", 0.16f, Order.Fx);
            beamCore = MakeLine("beamCore", 0.05f, Order.Fx + 1);
            Debug.Log($"[Puchi] boot auto={auto} p={pickP} c={pickC} seed={seed} platform={Application.platform}");
            if (auto || (pickP != null && pickC != null)) StartBattle(pickP ?? "fire", pickC ?? "water");
            else EnterSelect();
        }

        void ReadArgs()
        {
            var args = new Dictionary<string, string>();
            var url = Application.absoluteURL;
            int q = string.IsNullOrEmpty(url) ? -1 : url.IndexOf('?');
            if (q >= 0)
                foreach (var kv in url.Substring(q + 1).Split('&'))
                {
                    var p = kv.Split('=');
                    if (p.Length == 2) args[p[0]] = UnityEngine.Networking.UnityWebRequest.UnEscapeURL(p[1]);
                }
            var cl = System.Environment.GetCommandLineArgs();
            for (int i = 0; i < cl.Length; i++)
                if (cl[i].StartsWith("-puchi-") && i + 1 < cl.Length) args[cl[i].Substring(7)] = cl[i + 1];
            auto = args.TryGetValue("auto", out var a) && a == "1";
            debug = args.TryGetValue("debug", out var dbg) && dbg == "1";
            gallery = args.TryGetValue("gallery", out var gal) && gal == "1";
            if (args.TryGetValue("p", out var p1) && Valid(p1)) pickP = p1;
            if (args.TryGetValue("c", out var c1) && Valid(c1)) pickC = c1;
            if (args.TryGetValue("seed", out var sd) && uint.TryParse(sd, out var sv)) seed = sv;
            if (args.TryGetValue("mute", out var m)) Sfx.Muted = m == "1";
        }

        static bool Valid(string id) => id == "fire" || id == "water" || id == "light";

        void SetupCamera()
        {
            var go = new GameObject("Main Camera");
            go.tag = "MainCamera";
            cam = go.AddComponent<Camera>();
            cam.orthographic = true;
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = Pal.Hex("#181430");
            go.AddComponent<AudioListener>();
            var data = cam.GetUniversalAdditionalCameraData();
            data.renderPostProcessing = true;
            camBase = new Vector3(0, 3.45f, -10);
            go.transform.position = camBase;
            FitCamera();

            // 部屋全体を照らす環境光。色を JS 版に近く保つため白に近くし、ランプと技の光を上に足す
            var gl = globalLight = new GameObject("Global Light 2D").AddComponent<Light2D>();
            gl.lightType = Light2D.LightType.Global;
            gl.color = Pal.Hex("#f2eeff");
            gl.intensity = 0.92f;

            // Bloom・ビネットなどのポストエフェクト（設定は Resources/PuchiVolume）
            var vol = new GameObject("Volume").AddComponent<Volume>();
            vol.isGlobal = true;
            vol.sharedProfile = Resources.Load<VolumeProfile>("PuchiVolume");
        }

        // 部屋の全体と上の帯が入るように、画面の縦横比から大きさを決める
        void FitCamera()
        {
            float needW = 14.6f, needH = 8.7f;
            float aspect = Mathf.Max(0.5f, (float)Screen.width / Mathf.Max(1, Screen.height));
            camSize = Mathf.Max(needH / 2, needW / aspect / 2);
        }

        LineRenderer MakeLine(string name, float width, int order)
        {
            var lr = new GameObject(name).AddComponent<LineRenderer>();
            lr.sharedMaterial = Mats.Additive;
            lr.positionCount = 2;
            lr.widthMultiplier = width;
            lr.numCapVertices = 6;
            lr.sortingOrder = order;
            lr.useWorldSpace = true;
            lr.enabled = false;
            return lr;
        }

        // ---- キャラを選ぶ ------------------------------------------------
        void EnterSelect()
        {
            mode = Mode.Select;
            ClearBattle();
            hud.SetVisible(false);
            for (int i = 0; i < Characters.All.Length; i++)
            {
                var def = Characters.All[i];
                var sp = CharacterArt.Get(def).Portrait;
                var sr = Stage.Quad(actors, sp, new Vector2((i - 1) * 3.2f, 0), sp.bounds.size * 3.2f, Color.white, Order.Fighter, Mats.Lit, "select_" + def.Id);
                selectArt.Add(sr);
            }
            UpdateSelectText();
        }

        void UpdateSelectText()
        {
            if (gallery) { hud.Center.text = hud.Sub.text = hud.Banner.text = ""; return; }
            var d = Characters.All[selIndex];
            hud.Center.text = d.NameEn;
            hud.Center.color = Pal.Lighten(Pal.Hex(d.Color), 0.2f);
            hud.Sub.text = $"< A / D >  choose      J / Space  fight!\n\nNORMAL: {NormalName(d)}   SKILL: {Hud.SkillName(d)}";
            hud.Banner.text = "PUCHI HAJIKI  -  Unity prototype  (fire > wood > water > fire, light <> dark : x1.2)";
        }

        static string NormalName(CharacterDef d) => d.Normal.Type switch { "melee" => "FLAME PUNCH", "shot" => "BUBBLE SHOT", "beam" => "SPARK BEAM", _ => d.Normal.Type };

        void UpdateSelect(float dt)
        {
            var kb = Keyboard.current;
            if (kb != null)
            {
                int d = (kb.aKey.wasPressedThisFrame || kb.leftArrowKey.wasPressedThisFrame ? -1 : 0) + (kb.dKey.wasPressedThisFrame || kb.rightArrowKey.wasPressedThisFrame ? 1 : 0);
                if (d != 0)
                {
                    selIndex = (selIndex + d + Characters.All.Length) % Characters.All.Length;
                    sfx.Play("select");
                    UpdateSelectText();
                }
                if (kb.jKey.wasPressedThisFrame || kb.spaceKey.wasPressedThisFrame || kb.enterKey.wasPressedThisFrame)
                {
                    var me = Characters.All[selIndex].Id;
                    // 相手は自分以外の 2 体から順番に
                    var others = System.Array.FindAll(Characters.All, c => c.Id != me);
                    var foe = others[(matchNo++) % others.Length].Id;
                    sfx.Play("go");
                    StartBattle(me, foe);
                    return;
                }
            }
            float t = Time.time;
            for (int i = 0; i < selectArt.Count; i++)
            {
                bool on = gallery || i == selIndex;
                var sr = selectArt[i];
                float s = gallery ? 3.4f : on ? 3.6f + Mathf.Sin(t * 5) * 0.08f : 2.6f;
                var b = sr.sprite.bounds.size;
                sr.transform.localScale = Vector3.Lerp(sr.transform.localScale, new Vector3(s, s, 1), 1 - Mathf.Exp(-dt * 12));
                sr.color = on ? Color.white : new Color(0.55f, 0.55f, 0.7f, 1);
                if (on && !gallery && Random.value < dt * 20)
                    fx.Emit("spark", sr.transform.position + new Vector3(Random.Range(-0.7f, 0.7f), Random.Range(0.2f, 1.6f), 0), new Vector3(0, Random.Range(0.3f, 0.8f), 0), Random.Range(0.05f, 0.1f), Pal.Hex(Characters.All[i].Color), 0.8f);
            }
        }

        // ---- 試合 --------------------------------------------------------
        void ClearBattle()
        {
            foreach (var v in views) if (v) Destroy(v.gameObject);
            foreach (var p in projViews.Values) if (p) Destroy(p);
            projViews.Clear();
            foreach (var s in selectArt) if (s) Destroy(s.gameObject);
            selectArt.Clear();
            foreach (var f in fists.Values) if (f) Destroy(f);
            fists.Clear();
            Time.timeScale = 1;
            beamGlow.enabled = beamCore.enabled = false;
        }

        void StartBattle(string left, string right)
        {
            ClearBattle();
            mode = Mode.Battle;
            hud.SetVisible(true);
            hud.ShowControls(!auto);
            state = BattleSim.Create(new[] { new[] { left }, new[] { right } });
            human = auto ? -1 : 0;
            cpus = new[] { new CpuController(seed * 3 + 1), new CpuController(seed * 7 + 5) };
            for (int i = 0; i < 2; i++) views[i] = FighterView.Create(actors, Characters.Find(state.Sides[i].Members[0].Id), i, fx);
            hud.Banner.text = "";
            acc = freeze = slowT = 0;
            lastCount = -1;
            Debug.Log($"[Puchi] match start left={left} right={right} auto={auto}");
        }

        void Update()
        {
            float dt = Time.unscaledDeltaTime;
            FitCamera();
            AnimateAmbient(dt);
            if (Keyboard.current != null && Keyboard.current.mKey.wasPressedThisFrame) Sfx.Muted = !Sfx.Muted;
            switch (mode)
            {
                case Mode.Select: UpdateSelect(dt); break;
                case Mode.Battle:
                case Mode.Result:
                    UpdateBattle(dt);
                    break;
            }
            // カメラ：倒した瞬間に少し寄る＋揺れ
            zoom = Mathf.Lerp(zoom, zoomTarget, 1 - Mathf.Exp(-dt * 6));
            var basePos = Vector3.Lerp(camBase, new Vector3(zoomFocus.x, zoomFocus.y, camBase.z), zoom * 0.5f);
            cam.transform.position = basePos + fx.ShakeOffset;
            cam.orthographicSize = camSize * (1 - zoom * 0.22f);
        }

        void AnimateAmbient(float dt)
        {
            // ランプのゆらぎ
            float t = Time.time;
            for (int i = 0; i < lamps.Count; i++)
            {
                var c = lamps[i].color;
                c.a = 0.12f + Mathf.PerlinNoise(t * 2.3f, i * 7.1f) * 0.08f;
                lamps[i].color = c;
            }
            // 倒した瞬間は部屋を暗くして、光る演出を際立たせる（グローバルライトの明るさを動かす）
            globalLight.intensity = Mathf.Lerp(globalLight.intensity, 0.92f - zoom * 0.45f, 1 - Mathf.Exp(-dt * 8));
            // 部屋をただよう光の粒
            if (Random.value < dt * 10)
            {
                var p = World.Pos(Random.Range(-640f, 640f), Random.Range(-640f, -20f));
                fx.Emit("ember", p, new Vector3(Random.Range(-0.05f, 0.05f), Random.Range(0.03f, 0.12f), 0), Random.Range(0.02f, 0.05f), new Color(1, 0.85f, 0.6f, 0.35f), Random.Range(3f, 6f));
            }
        }

        FrameInput ReadHuman()
        {
            var kb = Keyboard.current;
            var i = new FrameInput();
            if (kb == null) return i;
            float x = 0;
            if (kb.aKey.isPressed || kb.leftArrowKey.isPressed) x -= 1;
            if (kb.dKey.isPressed || kb.rightArrowKey.isPressed) x += 1;
            i.MoveX = x;
            i.Drop = kb.sKey.isPressed || kb.downArrowKey.isPressed;
            i.Attack = kb.jKey.isPressed;
            i.Jump = latchJump;
            i.Skill = latchSkill;
            return i;
        }

        void UpdateBattle(float dt)
        {
            var kb = Keyboard.current;
            // 押した瞬間は、次に sim が進むまで覚えておく（フレームと sim の刻みがずれても取りこぼさない）
            if (kb != null)
            {
                if (kb.wKey.wasPressedThisFrame || kb.spaceKey.wasPressedThisFrame || kb.upArrowKey.wasPressedThisFrame) latchJump = true;
                if (kb.eKey.wasPressedThisFrame) latchSkill = true;
            }

            if (mode == Mode.Result)
            {
                resultT += dt;
                bool again = auto ? resultT > 4.5f : kb != null && resultT > 0.8f && (kb.jKey.wasPressedThisFrame || kb.spaceKey.wasPressedThisFrame || kb.enterKey.wasPressedThisFrame || kb.rKey.wasPressedThisFrame);
                if (again)
                {
                    zoomTarget = 0;
                    hud.Center.text = hud.Sub.text = "";
                    if (auto)
                    {
                        // 見本モードは組み合わせを回していく
                        var pairs = new[] { ("fire", "water"), ("water", "light"), ("light", "fire"), ("water", "fire"), ("light", "water"), ("fire", "light") };
                        matchNo++;
                        seed++;
                        var (l, r) = pairs[matchNo % pairs.Length];
                        StartBattle(l, r);
                    }
                    else EnterSelect();
                    return;
                }
                if (!auto && kb != null && kb.escapeKey.wasPressedThisFrame) { EnterSelect(); return; }
            }

            // ヒットストップ中は sim を止める。倒したときはスローモーション
            float simScale = 1;
            if (freeze > 0)
            {
                freeze -= dt;
                simScale = 0;
            }
            else if (slowT > 0)
            {
                slowT -= dt;
                simScale = 0.3f;
            }
            Time.timeScale = simScale == 0 ? 0.02f : simScale;
            acc += dt * simScale;
            int steps = 0;
            while (acc >= BattleSim.Tick && steps < 4)
            {
                acc -= BattleSim.Tick;
                steps++;
                var inputs = new FrameInput[2];
                for (int s = 0; s < 2; s++) inputs[s] = s == human ? ReadHuman() : cpus[s].Poll(state, s, BattleSim.Tick);
                latchJump = latchSkill = false;
                BattleSim.Step(state, inputs);
                foreach (var e in BattleSim.DrainEvents(state)) OnEvent(e);
                if (freeze > 0) { acc = 0; break; }
            }
            if (acc > BattleSim.Tick * 4) acc = 0;

            for (int s = 0; s < 2; s++)
            {
                var f = state.Sides[s].Fighter;
                if (views[s] == null || views[s].Id != f.Id)
                {
                    if (views[s]) Destroy(views[s].gameObject);
                    views[s] = FighterView.Create(actors, f.Def, s, fx);
                }
                views[s].Sync(state, f, dt * simScale);
            }
            SyncProjectiles();
            SyncActions(dt);
            if (debug && (debugT -= dt) <= 0)
            {
                debugT = 0.25f;
                var a0 = state.Sides[0].Fighter;
                var a1 = state.Sides[1].Fighter;
                Debug.Log($"[Puchi] pos phase={state.Phase} p0={a0.X:F0},{a0.Y:F0},{a0.Dir} p1={a1.X:F0},{a1.Y:F0}");
            }
            hud.Sync(state, views, human, dt);
            PhaseText();
        }

        void PhaseText()
        {
            if (state.Phase == "intro")
            {
                int n = Mathf.CeilToInt(state.PhaseT / 0.8f);
                if (n != lastCount)
                {
                    lastCount = n;
                    hud.Center.text = n >= 3 ? "READY?" : n.ToString();
                    hud.Center.color = Color.white;
                    hud.PunchCenter();
                    sfx.Play("tick", 0.8f, n >= 3 ? 0.8f : 1);
                }
                var a = Characters.Find(state.Sides[0].Members[0].Id);
                var b = Characters.Find(state.Sides[1].Members[0].Id);
                hud.Sub.text = $"{a.NameEn}  vs  {b.NameEn}";
            }
        }

        // ---- sim の出来事 → 演出 ------------------------------------------------
        void OnEvent(SimEvent e)
        {
            var pos = World.Pos(e.X, e.Y);
            switch (e.Type)
            {
                case "start":
                    hud.Center.text = "FIGHT!";
                    hud.Center.color = Pal.Hex("#ffe066");
                    hud.Sub.text = "";
                    hud.PunchCenter();
                    sfx.Play("go");
                    StartCoroutine(ClearCenter(0.7f));
                    break;
                case "jump":
                    views[e.Side]?.Kick(e.Air ? 7 : 5);
                    sfx.Play(e.Air ? "jump2" : "jump", 0.6f);
                    if (e.Air) fx.Pop(Tex.Ring, pos + new Vector3(0, 0.05f, 0), new Color(1, 1, 1, 0.6f), 0.2f, 0.7f, 0.3f);
                    fx.Burst("smoke", pos, e.Air ? 4 : 7, new Color(0.85f, 0.8f, 1f, 0.35f), 0.3f, 0.9f, 0.12f, 0.22f, 0.45f, 0, Mathf.PI, 0.2f);
                    break;
                case "touch":
                    views[e.Side]?.Kick(-6);
                    sfx.Play("land", 0.5f);
                    for (int i = 0; i < 6; i++)
                    {
                        float d = i % 2 == 0 ? 1 : -1;
                        fx.Emit("smoke", pos, new Vector3(d * Random.Range(0.4f, 1.0f), Random.Range(0.05f, 0.2f), 0), Random.Range(0.1f, 0.2f), new Color(0.85f, 0.8f, 1f, 0.3f), 0.4f);
                    }
                    break;
                case "normal":
                    NormalFx(e);
                    break;
                case "skill":
                    SkillFx(e);
                    break;
                case "hit":
                    HitFx(e, pos);
                    break;
                case "bounce":
                {
                    sfx.Play("bounce", Mathf.Clamp01(e.Power / 900f) + 0.3f);
                    fx.Shake(Mathf.Clamp(e.Power / 2400f, 0.1f, 0.4f));
                    var n = new Vector3(e.Nx, -e.Ny, 0);
                    for (int i = 0; i < 14; i++)
                    {
                        var v = (n + (Vector3)Random.insideUnitCircle * 0.9f).normalized * Random.Range(1f, 3.5f);
                        fx.Emit("spark", pos, v, Random.Range(0.04f, 0.09f), new Color(1, 0.9f, 0.7f), 0.35f);
                    }
                    fx.Pop(Tex.Ring, pos, new Color(1, 0.9f, 0.8f, 0.8f), 0.2f, 1.1f, 0.25f);
                    break;
                }
                case "fizzle":
                    if (e.Kind == "shot") fx.Burst("drop", pos, 8, Pal.Hex("#9fe0ff"), 0.5f, 1.6f, 0.04f, 0.08f, 0.4f, 0, Mathf.PI, 0.6f);
                    else fx.Burst("star", pos, 5, Pal.Hex("#fff6a0"), 0.4f, 1.2f, 0.06f, 0.12f, 0.35f);
                    break;
                case "ko":
                {
                    sfx.Play("ko", 1);
                    freeze = 0.18f;
                    slowT = 0.9f;
                    fx.Shake(0.9f);
                    zoomFocus = pos + new Vector3(0, 0.3f, 0);
                    zoomTarget = 1;
                    var col = Pal.Hex(Characters.Find(e.Id).Color);
                    fx.Burst("spark", pos + new Vector3(0, 0.2f, 0), 60, col, 2f, 7f, 0.06f, 0.16f, 0.9f);
                    fx.Burst("shard", pos + new Vector3(0, 0.2f, 0), 18, Hud.Blue, 2f, 5f, 0.1f, 0.2f, 1.2f, 0, Mathf.PI, 1.5f);
                    fx.Burst("smoke", pos + new Vector3(0, 0.2f, 0), 14, new Color(0.5f, 0.45f, 0.7f, 0.5f), 0.5f, 1.6f, 0.4f, 0.8f, 1.0f);
                    fx.Pop(Tex.Ring, pos + new Vector3(0, 0.2f, 0), Color.white, 0.3f, 4f, 0.5f);
                    fx.Pop(Tex.Glow, pos + new Vector3(0, 0.2f, 0), col, 0.5f, 3.5f, 0.6f);
                    fx.Flash(pos, col, 6, 6, 0.8f);
                    hud.Center.text = "K.O.!";
                    hud.Center.color = Pal.Hex("#ff7a5a");
                    hud.PunchCenter();
                    Debug.Log($"[Puchi] ko side={e.Side} id={e.Id} t={state.Time:F2}");
                    break;
                }
                case "over":
                {
                    mode = Mode.Result;
                    resultT = 0;
                    var w = state.Winner;
                    string msg = w == null ? "DRAW" : auto ? $"{Characters.Find(state.Sides[w.Value].Members[0].Id).NameEn} WINS!" : w == human ? "YOU WIN!" : "YOU LOSE...";
                    hud.Center.text = msg;
                    hud.Center.color = w == null ? Color.white : (auto ? Pal.Hex(Characters.Find(state.Sides[w.Value].Members[0].Id).Color) : w == human ? Pal.Hex("#ffe066") : Pal.Hex("#8fa0ff"));
                    hud.Sub.text = auto ? "next match soon..." : "J / Space : choose again";
                    hud.PunchCenter();
                    if (w != null && (auto || w == human)) sfx.Play("win", 0.9f);
                    if (w != null)
                    {
                        var wp = views[w.Value].BodyCenter;
                        for (int i = 0; i < 4; i++) fx.Burst("star", wp + new Vector3(0, 0.3f, 0), 10, Pal.Hex(i % 2 == 0 ? "#ffe066" : "#ffffff"), 1f, 3f, 0.08f, 0.16f, 1.2f, 0, Mathf.PI, 2f);
                    }
                    Debug.Log($"[Puchi] match over winner={(w.HasValue ? w.Value.ToString() : "draw")} time={state.Time:F2}s");
                    break;
                }
            }
        }

        System.Collections.IEnumerator ClearCenter(float delay)
        {
            yield return new WaitForSecondsRealtime(delay);
            if (state != null && state.Phase == "fight") hud.Center.text = "";
        }

        void HitFx(SimEvent e, Vector3 pos)
        {
            var atk = state.Sides[e.By].Fighter.Def;
            var col = Pal.Hex(atk.Color);
            bool big = e.Power > 400;
            // 強い攻撃ほど長く止める（ヒットストップ）・大きく揺らす
            freeze = Mathf.Max(freeze, big ? 0.11f : 0.06f);
            fx.Shake(big ? 0.55f : 0.28f);
            sfx.Play(big ? "hitBig" : "hit", big ? 1 : 0.8f);
            fx.Pop(Tex.Ring, pos, Color.Lerp(col, Color.white, 0.5f), 0.15f, big ? 1.8f : 1.0f, big ? 0.35f : 0.22f);
            fx.Pop(Tex.Star4, pos, Color.white, 0.1f, big ? 1.0f : 0.6f, 0.14f, Mats.Additive, Order.FxTop, 0);
            fx.Pop(Tex.Glow, pos, col, 0.3f, big ? 1.6f : 1.0f, 0.25f);
            float dir = e.Nx;
            fx.Burst("spark", pos, big ? 34 : 18, Color.Lerp(col, Color.white, 0.35f), 2f, big ? 7f : 5f, 0.04f, 0.1f, 0.4f, dir, 1.1f);
            fx.Burst("spark", pos, 8, Color.white, 1f, 3f, 0.03f, 0.06f, 0.25f);
            fx.Flash(pos, col, big ? 4 : 2.5f, big ? 3.5f : 2.2f, 0.3f);
            if (atk.Id == "fire") fx.Burst("ember", pos, 12, Pal.Hex("#ffb347"), 0.5f, 2f, 0.05f, 0.12f, 0.6f, dir, 1.2f, 0.6f);
            if (atk.Id == "water") fx.Burst("drop", pos, 14, Pal.Hex("#9fe0ff"), 1f, 3f, 0.04f, 0.09f, 0.5f, dir, 1.2f, 1f);
            if (atk.Id == "light") fx.Burst("star", pos, 8, Pal.Hex("#fff6a0"), 1f, 3f, 0.06f, 0.12f, 0.5f, dir, 1.4f);
            // クリスタルが割れた
            if (e.CrystalsAfter < e.CrystalsBefore)
                fx.Burst("shard", pos + new Vector3(0, 0.25f, 0), 6 * (e.CrystalsBefore - e.CrystalsAfter), Hud.Blue, 1f, 2.5f, 0.06f, 0.12f, 0.8f, 0, Mathf.PI, 1.2f);
            hud.Popup(pos, e.Dmg.ToString("0.#"), e.Adv ? Pal.Hex("#ffe066") : Color.white, e.Adv ? 30 : 24);
            if (e.Adv)
            {
                hud.Popup(pos + new Vector3(0, 0.45f, 0), "ADVANTAGE x1.2!", Pal.Hex("#ff9a4a"), 22, 1.2f);
                sfx.Play("adv", 0.8f);
            }
            Debug.Log($"[Puchi] hit {atk.Id}->{state.Sides[e.Side].Fighter.Id} kind={e.Kind} base={e.BaseDmg} dmg={e.Dmg} adv={e.Adv} crystals={e.CrystalsBefore}->{e.CrystalsAfter}");
        }

        void NormalFx(SimEvent e)
        {
            var v = views[e.Side];
            if (!v) return;
            var f = state.Sides[e.Side].Fighter;
            switch (e.Kind)
            {
                case "melee":
                    sfx.Play("punch", 0.7f);
                    v.Kick(-3);
                    break;
                case "shot":
                    sfx.Play("shot", 0.6f);
                    fx.Burst("bubble", v.BodyCenter + new Vector3(f.Dir * 0.2f, 0, 0), 3, new Color(0.7f, 0.9f, 1, 0.8f), 0.2f, 0.6f, 0.05f, 0.1f, 0.5f, f.Dir, 0.6f);
                    break;
                case "beam":
                    sfx.Play("beam", 0.55f);
                    break;
            }
        }

        void SkillFx(SimEvent e)
        {
            var v = views[e.Side];
            if (!v) return;
            var c = v.BodyCenter;
            switch (e.Kind)
            {
                case "dash":
                    sfx.Play("dash", 0.9f);
                    fx.Shake(0.2f);
                    fx.Burst("ember", c, 24, Pal.Hex("#ff7a2a"), 1f, 3f, 0.08f, 0.18f, 0.5f, -e.Nx, 0.7f);
                    fx.Flash(c, Pal.Hex("#ff8a3a"), 3, 3, 0.4f);
                    break;
                case "ring":
                {
                    sfx.Play("ring", 0.9f);
                    float r = 115 * World.PxToUnit;
                    for (int i = 0; i < 3; i++)
                    {
                        var ring = fx.Pop(Tex.Ring, c, Pal.Hex(i == 1 ? "#ffffff" : "#5cc3ff", 0.9f), 0.3f + i * 0.1f, r * 2.3f - i * 0.25f, 0.45f + i * 0.08f, Mats.Additive, Order.Fx, 400 - i * 150);
                    }
                    for (int i = 0; i < 40; i++)
                    {
                        float a = i / 40f * Mathf.PI * 2;
                        var p = c + new Vector3(Mathf.Cos(a), Mathf.Sin(a), 0) * r * 0.4f;
                        var vel = new Vector3(-Mathf.Sin(a), Mathf.Cos(a), 0) * 2.5f + new Vector3(Mathf.Cos(a), Mathf.Sin(a), 0) * 1.5f;
                        fx.Emit(i % 2 == 0 ? "drop" : "spark", p, vel, Random.Range(0.05f, 0.1f), Pal.Hex(i % 3 == 0 ? "#ffffff" : "#7ad4ff"), 0.5f);
                    }
                    fx.Flash(c, Pal.Hex("#5cc3ff"), 3.5f, 3.5f, 0.5f);
                    fx.Shake(0.25f);
                    break;
                }
                case "spread":
                    sfx.Play("stars", 0.9f);
                    fx.Pop(Tex.Star5, c + new Vector3(e.Nx * 0.25f, 0, 0), Pal.Hex("#fff6a0"), 0.2f, 1.2f, 0.25f, Mats.Additive, Order.FxTop, 300);
                    fx.Flash(c, Pal.Hex("#ffe066"), 3, 3, 0.4f);
                    break;
            }
        }

        // 弾：sim の弾ごとに見た目を 1 つ持ち、消えたら片づける
        void SyncProjectiles()
        {
            var alive = new HashSet<int>();
            foreach (var pr in state.Projectiles)
            {
                alive.Add(pr.Id);
                if (!projViews.TryGetValue(pr.Id, out var go)) projViews[pr.Id] = go = MakeProjectile(pr);
                go.transform.position = World.Pos(pr.X, pr.Y);
                float ang = Mathf.Atan2(-pr.Vy, pr.Vx) * Mathf.Rad2Deg;
                if (pr.Kind == "shot")
                {
                    go.transform.rotation = Quaternion.Euler(0, 0, ang);
                    var wob = 1 + Mathf.Sin(Time.time * 30 + pr.Id) * 0.08f;
                    go.transform.GetChild(0).localScale = new Vector3(wob, 2 - wob, 1) * 0.26f;
                    if (Random.value < 0.4f) fx.Emit("bubble", go.transform.position, new Vector3(0, 0.2f, 0), Random.Range(0.04f, 0.08f), new Color(0.8f, 0.95f, 1, 0.6f), 0.4f);
                }
                else
                {
                    go.transform.GetChild(0).Rotate(0, 0, 720 * Time.deltaTime);
                    if (Random.value < 0.6f) fx.Emit("star", go.transform.position, Vector3.zero, Random.Range(0.05f, 0.1f), Pal.Hex("#fff6a0"), 0.3f);
                }
            }
            var dead = new List<int>();
            foreach (var kv in projViews) if (!alive.Contains(kv.Key)) dead.Add(kv.Key);
            foreach (var id in dead)
            {
                var go = projViews[id];
                // 尾は少し残してから消す
                var tr = go.GetComponent<TrailRenderer>();
                if (tr) tr.emitting = false;
                go.transform.GetChild(0).gameObject.SetActive(false);
                Destroy(go, 0.3f);
                projViews.Remove(id);
            }
        }

        GameObject MakeProjectile(Projectile pr)
        {
            var go = new GameObject("proj_" + pr.Kind);
            go.transform.SetParent(actors, false);
            go.transform.position = World.Pos(pr.X, pr.Y);
            bool shot = pr.Kind == "shot";
            var art = new GameObject("art");
            art.transform.SetParent(go.transform, false);
            var sr = art.AddComponent<SpriteRenderer>();
            sr.sprite = shot ? Tex.Drop : Tex.Star5;
            sr.sortingOrder = Order.Fx + 2;
            sr.sharedMaterial = shot ? Mats.Unlit : Mats.Additive;
            sr.color = shot ? Color.white : Pal.Hex("#fff3a0");
            art.transform.localScale = Vector3.one * (shot ? 0.26f : 0.34f);
            var tr = go.AddComponent<TrailRenderer>();
            tr.sharedMaterial = Mats.Additive;
            tr.time = shot ? 0.18f : 0.22f;
            tr.widthMultiplier = shot ? 0.14f : 0.2f;
            tr.widthCurve = AnimationCurve.Linear(0, 1, 1, 0);
            var g = new Gradient();
            var c = shot ? Pal.Hex("#7ad4ff") : Pal.Hex("#ffe066");
            g.SetKeys(new[] { new GradientColorKey(Color.white, 0), new GradientColorKey(c, 0.4f), new GradientColorKey(c, 1) },
                new[] { new GradientAlphaKey(0.9f, 0), new GradientAlphaKey(0, 1) });
            tr.colorGradient = g;
            tr.sortingOrder = Order.Fx + 1;
            tr.numCapVertices = 4;
            // 弾のまわりの光
            var glow = new GameObject("glow").AddComponent<SpriteRenderer>();
            glow.transform.SetParent(go.transform, false);
            glow.sprite = Tex.Glow;
            glow.sharedMaterial = Mats.Additive;
            glow.color = shot ? new Color(0.45f, 0.8f, 1f, 0.45f) : new Color(1, 0.9f, 0.4f, 0.6f);
            glow.sortingOrder = Order.Fx;
            glow.transform.localScale = Vector3.one * (shot ? 0.8f : 0.9f);
            return go;
        }

        // 体の前に出す技（パンチ・ビーム）の見た目。技の進み具合（action.T）から作る
        readonly Dictionary<int, GameObject> fists = new Dictionary<int, GameObject>();
        void SyncActions(float dt)
        {
            bool beamOn = false;
            for (int s = 0; s < 2; s++)
            {
                var f = state.Sides[s].Fighter;
                var a = f.Action;
                var v = views[s];
                // ひのこパンチ：拳が前へ突き出て、うしろへ炎が流れる
                bool punch = a != null && a.Kind == "punch" && !f.Down;
                if (punch && !fists.ContainsKey(s))
                {
                    var go = new GameObject("fist");
                    go.transform.SetParent(actors, false);
                    var sr = go.AddComponent<SpriteRenderer>();
                    sr.sprite = Tex.Fist;
                    sr.sharedMaterial = Mats.Unlit;
                    sr.sortingOrder = Order.Fx + 3;
                    fists[s] = go;
                }
                if (fists.TryGetValue(s, out var fist))
                {
                    if (!punch) { Destroy(fist); fists.Remove(s); }
                    else
                    {
                        var p = f.Def.Normal.P;
                        float ext = Mathf.Clamp01(a.T / p.Startup);
                        float fade = 1 - Mathf.Clamp01((a.T - p.Startup) / 0.15f);
                        float along = (BattleSim.HW + f.Def.Stats.AttackRange * 0.55f * ext) * World.PxToUnit;
                        var c = v.BodyCenter + new Vector3(a.Dir * along, 0, 0);
                        fist.transform.position = c;
                        fist.transform.localScale = new Vector3(a.Dir * 0.24f, 0.24f, 1) * (0.7f + ext * 0.4f);
                        fist.GetComponent<SpriteRenderer>().color = new Color(1, 1, 1, fade);
                        fx.Emit("ember", c - new Vector3(a.Dir * 0.08f, 0, 0), new Vector3(-a.Dir * Random.Range(1f, 2.5f), Random.Range(-0.3f, 0.3f), 0), Random.Range(0.06f, 0.14f), Pal.Hex(Random.value < 0.5f ? "#ffe066" : "#ff7a2a", fade), 0.2f);
                    }
                }
                // きらめきビーム：一瞬で届く光線（太い光＋白い芯＋先の星）
                if (a != null && a.Kind == "beam" && !f.Down)
                {
                    var p = f.Def.Normal.P;
                    if (a.T >= p.Startup)
                    {
                        float u = Mathf.Clamp01((a.T - p.Startup) / 0.12f);
                        float by = f.Y - BattleSim.BodyH * 0.55f;
                        float bx0 = f.X + a.Dir * BattleSim.HW * 0.6f;
                        float bx1 = bx0 + a.Dir * a.Len;
                        var p0 = World.Pos(bx0, by);
                        var p1 = World.Pos(bx1, by);
                        beamGlow.SetPosition(0, p0);
                        beamGlow.SetPosition(1, p1);
                        beamCore.SetPosition(0, p0);
                        beamCore.SetPosition(1, p1);
                        beamGlow.startColor = beamGlow.endColor = new Color(1, 0.88f, 0.4f, 0.7f * (1 - u));
                        beamCore.startColor = beamCore.endColor = new Color(1.6f, 1.55f, 1.3f, 1 - u);
                        beamGlow.widthMultiplier = 0.16f * (1 - u * 0.5f);
                        beamOn = true;
                        if (a.Hi == 1 && u < 0.2f)
                        {
                            fx.Pop(Tex.Star4, p1, Pal.Hex("#fff6a0"), 0.15f, 0.5f, 0.15f, Mats.Additive, Order.FxTop, 600);
                            fx.Flash((p0 + p1) / 2, Pal.Hex("#ffe066"), 1.5f, 2.2f, 0.15f);
                            for (int i = 0; i < 3; i++) fx.Emit("spark", Vector3.Lerp(p0, p1, Random.value), new Vector3(0, Random.Range(-0.5f, 0.5f), 0), 0.05f, Pal.Hex("#fff6a0"), 0.25f);
                        }
                    }
                }
            }
            beamGlow.enabled = beamCore.enabled = beamOn;
        }
    }
}
