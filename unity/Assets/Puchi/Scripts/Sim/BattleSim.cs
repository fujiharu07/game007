// ぷちはじき Unity 試作 — 対戦のシミュレーション（JS 版 battle-sim.js の移植）
//
// 入力を受け取って状態を 1 ティック（1/60 秒）進めることだけをする。描画・入力機器・乱数には触らない。
// 座標は JS 版と同じ「論理 px」。x は右、y は下が正。床の上面が y = 0、キャラの (x, y) は足元の中心。
// 描画側（Puchi.Game）が 1 px = 0.01 ユニットに直し、y を反転して表示する。
//
// 移したもの：移動・2 段ジャンプ・すり抜け床・急降下・壁/天井/床での跳ね返り・ふっとび・無敵・先行入力、
// 通常攻撃 melee / shot / beam、スキル dash / ring / spread、相性 ×1.2、クリスタル 5 個、勝敗。
using System;
using System.Collections.Generic;

namespace Puchi.Sim
{
    public struct FrameInput
    {
        public float MoveX; // -1〜1
        public bool Jump;   // 押した瞬間だけ true
        public bool Drop;   // 下を押している
        public bool Attack; // 押している間は攻撃間隔ごとに出つづける
        public bool Skill;
    }

    public struct Plat { public float X0, X1, Y; public Plat(float a, float b, float y) { X0 = a; X1 = b; Y = y; } }

    public sealed class Member { public string Id; public float Hp; }

    public sealed class Action
    {
        public string Kind; // punch / beam / shoot / dash / ring / cast
        public bool Normal;
        public float T, Dur;
        public float[] Hits = Array.Empty<float>();
        public int Hi;
        public int Dir;
        public float Len, Radius;
        public bool Struck;
    }

    public sealed class Fighter
    {
        public int Side, Mi;
        public string Id;
        public float X, Y, Vx, Vy;
        public int Dir;
        public bool Grounded;
        public int Jumps;
        public float DropT;
        public bool FastFall, Moving;
        public float AtkCd, SkillCd, Invuln, StunT, HitT, BufAtk, BufSkill;
        public Action Action;
        public bool Down;
        public CharacterDef Def => Characters.Find(Id);
    }

    public sealed class Projectile
    {
        public int Id, Side;
        public string Kind; // shot / star
        public string Cid;
        public float X, Y, Vx, Vy, Travel, MaxDist, Dmg, Radius, Kb, Angle;
    }

    public sealed class SideState
    {
        public List<Member> Members = new List<Member>();
        public int Active;
        public Fighter Fighter;
    }

    // 描画側が演出（パーティクル・音・ヒットストップ・画面の揺れ）に使う出来事
    public sealed class SimEvent
    {
        public string Type; // start / jump / touch / bounce / hit / ko / over / enter / normal / skill
        public int Side = -1, By = -1;
        public string Kind, Id;
        public float X, Y, Nx, Ny, Power, Dmg, BaseDmg;
        public bool Adv, Air;
        public int CrystalsBefore, CrystalsAfter;
        public int Winner = -2; // over のとき。-1 は引き分け
    }

    public sealed class BattleState
    {
        public int Tick;
        public float Time;
        public string Phase = "intro"; // intro → fight → ko → (next → fight …) → over
        public float PhaseT;
        public int NextId = 1;
        public SideState[] Sides = new SideState[2];
        public List<Projectile> Projectiles = new List<Projectile>();
        public List<SimEvent> Events = new List<SimEvent>();
        public int? Winner;  // over のときだけ意味がある。null は引き分け
        public bool Over => Phase == "over";
    }

    public static class BattleSim
    {
        public const float Tick = 1f / 60f;
        public static readonly (float left, float right, float top, float bottom) Room = (-660, 660, -660, 0);
        public static readonly Plat[] Plats =
        {
            new Plat(-420, -230, -115), new Plat(230, 420, -115), new Plat(-130, 130, -230),
            new Plat(-390, -200, -345), new Plat(200, 390, -345),
        };

        public const float BodyW = 30, BodyH = 40, HW = BodyW / 2;
        public const float HpPerCrystal = 100;
        const float Invuln = 0.3f, SpawnX = 300, FirstSkillCd = 3, InputBuffer = 0.2f;
        const float Gravity = 1500, MaxFall = 640, FastFallV = 900, JumpV = 600, AirJumpV = 540;
        const int AirJumps = 1;
        const float RunScale = 1.4f, GroundAcc = 2600, AirAcc = 1100, DropTime = 0.25f;
        const float BounceMin = 260, BounceK = 0.5f;
        const float KbGrowth = 0.6f, StunPerKb = 0.0012f, MaxStun = 0.9f;
        public static readonly Dictionary<string, float> PhaseTime = new Dictionary<string, float> { { "intro", 2.4f }, { "ko", 1.5f }, { "next", 1.4f } };
        const float Deg = MathF.PI / 180f;

        public static float MaxHp => Characters.CrystalCount * HpPerCrystal;
        public static int CrystalsOf(float hp) => (int)MathF.Ceiling(hp / HpPerCrystal - 1e-6f);
        static int Sign(float v) => v < 0 ? -1 : 1;
        static float Len(float x, float y) => MathF.Sqrt(x * x + y * y);
        static float Clamp(float v, float a, float b) => v < a ? a : v > b ? b : v;

        // teams[0] が左（自分）、teams[1] が右。並び順が出撃順。全員クリスタル 5 個から
        public static BattleState Create(string[][] teams)
        {
            var s = new BattleState { PhaseT = PhaseTime["intro"] };
            for (int i = 0; i < 2; i++)
            {
                var side = new SideState();
                foreach (var id in teams[i]) side.Members.Add(new Member { Id = id, Hp = MaxHp });
                side.Fighter = Spawn(i, 0, side.Members[0].Id);
                s.Sides[i] = side;
            }
            return s;
        }

        static Fighter Spawn(int side, int mi, string id)
        {
            int dir = side == 0 ? 1 : -1;
            return new Fighter { Side = side, Mi = mi, Id = id, X = -dir * SpawnX, Y = 0, Dir = dir, Grounded = true, Jumps = AirJumps, SkillCd = FirstSkillCd };
        }

        public static Fighter OpponentOf(BattleState s, int side) => s.Sides[1 - side].Fighter;
        public static Member MemberOf(BattleState s, Fighter f) => s.Sides[f.Side].Members[f.Mi];

        public static List<SimEvent> DrainEvents(BattleState s)
        {
            var e = new List<SimEvent>(s.Events);
            s.Events.Clear();
            return e;
        }

        // ---- 1 ティック進める -----------------------------------------------
        public static void Step(BattleState s, FrameInput[] inputs, float dt = Tick)
        {
            s.Tick++;
            s.Time += dt;
            if (s.Phase == "over") return;
            if (s.Phase != "fight")
            {
                s.PhaseT -= dt;
                if (s.PhaseT <= 0) AdvancePhase(s);
                return;
            }
            var a = s.Sides[0].Fighter;
            var b = s.Sides[1].Fighter;
            // 両者を同じティックで動かし、倒れたかはティックの最後にまとめて判定する（相打ちもありうる）
            UpdateFighter(s, a, Sanitize(inputs[0]), dt);
            UpdateFighter(s, b, Sanitize(inputs[1]), dt);
            Separate(a, b);
            UpdateProjectiles(s, dt);

            bool anyDown = false;
            foreach (var f in new[] { a, b })
            {
                if (MemberOf(s, f).Hp <= 0)
                {
                    f.Down = true;
                    f.Action = null;
                    anyDown = true;
                    s.Events.Add(new SimEvent { Type = "ko", Side = f.Side, Id = f.Id, X = f.X, Y = f.Y });
                }
            }
            if (anyDown)
            {
                s.Phase = "ko";
                s.PhaseT = PhaseTime["ko"];
                s.Projectiles.Clear();
            }
        }

        static FrameInput Sanitize(FrameInput i)
        {
            if (float.IsNaN(i.MoveX) || float.IsInfinity(i.MoveX)) i.MoveX = 0;
            i.MoveX = Clamp(i.MoveX, -1, 1);
            return i;
        }

        static void AdvancePhase(BattleState s)
        {
            if (s.Phase == "intro" || s.Phase == "next")
            {
                s.Phase = "fight";
                s.Events.Add(new SimEvent { Type = "start" });
                return;
            }
            if (s.Phase != "ko") return;
            var wiped = new bool[2];
            for (int i = 0; i < 2; i++)
            {
                var side = s.Sides[i];
                if (!side.Fighter.Down) continue;
                side.Active++;
                wiped[i] = side.Active >= side.Members.Count;
            }
            if (wiped[0] || wiped[1])
            {
                s.Phase = "over";
                s.Winner = wiped[0] && wiped[1] ? (int?)null : wiped[0] ? 1 : 0;
                s.Events.Add(new SimEvent { Type = "over", Winner = s.Winner ?? -1 });
                return;
            }
            for (int i = 0; i < 2; i++)
            {
                var side = s.Sides[i];
                if (side.Fighter.Down)
                {
                    side.Fighter = Spawn(i, side.Active, side.Members[side.Active].Id);
                    s.Events.Add(new SimEvent { Type = "enter", Side = i, Id = side.Fighter.Id });
                }
                else
                {
                    var keep = side.Fighter;
                    var fresh = Spawn(i, keep.Mi, keep.Id);
                    fresh.SkillCd = keep.SkillCd;
                    side.Fighter = fresh;
                }
            }
            s.Phase = "next";
            s.PhaseT = PhaseTime["next"];
        }

        // ---- キャラ 1 体の更新 ----------------------------------------------
        static void UpdateFighter(BattleState s, Fighter f, FrameInput inp, float dt)
        {
            var ch = f.Def;
            var st = ch.Stats;
            f.AtkCd = MathF.Max(0, f.AtkCd - dt);
            f.SkillCd = MathF.Max(0, f.SkillCd - dt);
            f.Invuln = MathF.Max(0, f.Invuln - dt);
            f.HitT = MathF.Max(0, f.HitT - dt);
            f.DropT = MathF.Max(0, f.DropT - dt);
            f.StunT = MathF.Max(0, f.StunT - dt);

            bool stunned = f.StunT > 0;
            float mx = stunned ? 0 : inp.MoveX;
            f.Moving = MathF.Abs(mx) > 0.1f;
            if (f.Action == null && f.Moving) f.Dir = Sign(mx);

            if (!stunned)
            {
                f.BufAtk = inp.Attack ? InputBuffer : MathF.Max(0, f.BufAtk - dt);
                f.BufSkill = inp.Skill ? InputBuffer : MathF.Max(0, f.BufSkill - dt);
            }
            else { f.BufAtk = 0; f.BufSkill = 0; }

            // ジャンプ：地上なら 1 段目、空中なら残りの空中ジャンプ。通常攻撃の最中でも跳べる
            bool canAct = !stunned && (f.Action == null || f.Action.Normal);
            if (inp.Jump && canAct)
            {
                if (f.Grounded)
                {
                    f.Vy = -JumpV;
                    f.Grounded = false;
                    s.Events.Add(new SimEvent { Type = "jump", Side = f.Side, X = f.X, Y = f.Y, Air = false });
                }
                else if (f.Jumps > 0)
                {
                    f.Jumps--;
                    f.Vy = -AirJumpV;
                    f.FastFall = false;
                    s.Events.Add(new SimEvent { Type = "jump", Side = f.Side, X = f.X, Y = f.Y, Air = true });
                }
            }
            // 下：すり抜け床の上なら降りる。空中で落ちはじめていれば急降下
            if (inp.Drop && !stunned)
            {
                if (f.Grounded && SurfaceUnder(f) != -1)
                {
                    f.Grounded = false;
                    f.DropT = DropTime;
                    f.Y += 1;
                }
                else if (!f.Grounded && f.Vy > -120) f.FastFall = true;
            }

            // スキルは通常攻撃の動作を打ち消して出せる
            if (f.Action != null && f.Action.Normal && f.BufSkill > 0 && f.SkillCd <= 0) f.Action = null;
            if (f.Action != null) ProgressAction(s, f, dt);
            if (f.Action == null && !stunned)
            {
                if (f.BufSkill > 0 && f.SkillCd <= 0) { f.BufSkill = 0; StartSkill(s, f, ch); }
                else if (f.BufAtk > 0 && f.AtkCd <= 0) { f.BufAtk = 0; StartNormal(s, f, ch); }
            }

            var a = f.Action;
            if (a != null && a.Kind == "dash") f.Vx = a.Dir * ch.Skill.P.Speed;
            else if (stunned) f.Vx *= MathF.Exp((f.Grounded ? -6 : -0.8f) * dt);
            else
            {
                float target = mx * st.MoveSpeed * RunScale * MoveFactor(f);
                float acc = (f.Grounded ? GroundAcc : AirAcc) * dt;
                f.Vx += Clamp(target - f.Vx, -acc, acc);
            }

            if (a != null && a.Kind == "dash") f.Vy = 0;
            else if (!f.Grounded)
            {
                f.Vy += Gravity * dt;
                float cap = f.FastFall ? FastFallV : MaxFall;
                if (f.FastFall && f.Vy < FastFallV) f.Vy = MathF.Max(f.Vy, FastFallV * 0.6f);
                if (!stunned && f.Vy > cap) f.Vy = cap;
            }
            MoveAndCollide(s, f, dt);
        }

        static float MoveFactor(Fighter f)
        {
            var a = f.Action;
            if (a == null) return 1;
            switch (a.Kind)
            {
                case "ring":
                case "cast": return 0.3f;
                default: return 0.55f;
            }
        }

        // 足元の面。0 = 床、1〜 = 足場の番号 + 1、-1 = 空中。（床なら降りられないので 0 を返す）
        static int SurfaceUnderRaw(Fighter f)
        {
            if (MathF.Abs(f.Y - Room.bottom) < 0.5f) return 0;
            for (int i = 0; i < Plats.Length; i++)
            {
                var p = Plats[i];
                if (MathF.Abs(f.Y - p.Y) < 0.5f && f.X >= p.X0 && f.X <= p.X1) return i + 1;
            }
            return -1;
        }
        // すり抜け床の上なら足場の番号（0〜）、床なら -1、空中なら -2
        static int SurfaceUnder(Fighter f)
        {
            int r = SurfaceUnderRaw(f);
            return r == 0 ? -1 : r < 0 ? -2 : r - 1;
        }

        static void Land(BattleState s, Fighter f, float y)
        {
            bool wasAir = !f.Grounded;
            f.Y = y; f.Vy = 0; f.Grounded = true; f.Jumps = AirJumps; f.FastFall = false;
            if (wasAir) s.Events.Add(new SimEvent { Type = "touch", Side = f.Side, X = f.X, Y = y });
        }

        static bool BounceOff(Fighter f, float v) => f.StunT > 0 && MathF.Abs(v) > BounceMin;

        static void MoveAndCollide(BattleState s, Fighter f, float dt)
        {
            float py = f.Y;
            f.X += f.Vx * dt;
            f.Y += f.Vy * dt;
            float minX = Room.left + HW, maxX = Room.right - HW;
            if (f.X < minX || f.X > maxX)
            {
                int wall = f.X < minX ? -1 : 1;
                f.X = wall < 0 ? minX : maxX;
                if (f.Vx * wall > 0)
                {
                    if (BounceOff(f, f.Vx))
                    {
                        s.Events.Add(new SimEvent { Type = "bounce", Side = f.Side, X = f.X + wall * HW, Y = f.Y - BodyH / 2, Nx = -wall, Ny = 0, Power = MathF.Abs(f.Vx) });
                        f.Vx = -f.Vx * BounceK;
                    }
                    else f.Vx = 0;
                }
            }
            float minY = Room.top + BodyH;
            if (f.Y < minY)
            {
                f.Y = minY;
                if (f.Vy < 0)
                {
                    if (BounceOff(f, f.Vy))
                    {
                        s.Events.Add(new SimEvent { Type = "bounce", Side = f.Side, X = f.X, Y = Room.top, Nx = 0, Ny = 1, Power = -f.Vy });
                        f.Vy = -f.Vy * BounceK;
                    }
                    else f.Vy = 0;
                }
            }
            if (f.Y >= Room.bottom)
            {
                if (f.Vy > 0 && !f.Grounded && BounceOff(f, f.Vy))
                {
                    s.Events.Add(new SimEvent { Type = "bounce", Side = f.Side, X = f.X, Y = Room.bottom, Nx = 0, Ny = -1, Power = f.Vy });
                    f.Y = Room.bottom;
                    f.Vy = -f.Vy * BounceK;
                }
                else Land(s, f, Room.bottom);
            }
            // すり抜け床：落ちてきて、前のティックで面より上にいたときだけ乗る
            if (!f.Grounded && f.Vy >= 0 && f.DropT <= 0)
            {
                foreach (var p in Plats)
                {
                    if (py <= p.Y + 0.5f && f.Y >= p.Y && f.X >= p.X0 && f.X <= p.X1) { Land(s, f, p.Y); break; }
                }
            }
            if (f.Grounded && SurfaceUnderRaw(f) < 0) f.Grounded = false;
        }

        static void ClampToRoom(Fighter f)
        {
            f.X = Clamp(f.X, Room.left + HW, Room.right - HW);
            f.Y = Clamp(f.Y, Room.top + BodyH, Room.bottom);
        }

        // ---- 通常攻撃 ----------------------------------------------------
        static void StartNormal(BattleState s, Fighter f, CharacterDef ch)
        {
            var st = ch.Stats;
            var p = ch.Normal.P;
            f.AtkCd = st.AttackInterval;
            int dir = f.Dir;
            switch (ch.Normal.Type)
            {
                case "melee":
                {
                    float su = p.Startup >= 0 ? p.Startup : 0.07f;
                    f.Action = new Action { Kind = "punch", Normal = true, Dur = su + (p.Recover >= 0 ? p.Recover : 0.15f), Hits = new[] { su }, Dir = dir };
                    break;
                }
                case "shot":
                    AddProjectile(s, f, "shot", dir, 0, p.Speed > 0 ? p.Speed : 380, st.AttackRange, st.Attack, p.Radius > 0 ? p.Radius : 9, p.Kb > 0 ? p.Kb : 150, p.Angle);
                    f.Action = new Action { Kind = "shoot", Normal = true, Dur = 0.15f, Dir = dir };
                    break;
                case "beam":
                {
                    float su = p.Startup >= 0 ? p.Startup : 0.03f;
                    f.Action = new Action { Kind = "beam", Normal = true, Dur = su + 0.11f, Hits = new[] { su }, Dir = dir, Len = st.AttackRange };
                    break;
                }
            }
            s.Events.Add(new SimEvent { Type = "normal", Side = f.Side, Id = f.Id, Kind = ch.Normal.Type, X = f.X, Y = f.Y });
        }

        // ---- スキル ------------------------------------------------------
        static void StartSkill(BattleState s, Fighter f, CharacterDef ch)
        {
            var st = ch.Stats;
            var p = ch.Skill.P;
            f.SkillCd = st.SkillCooldown;
            int dir = f.Dir;
            switch (ch.Skill.Type)
            {
                case "dash":
                    f.Action = new Action { Kind = "dash", Dur = p.Time > 0 ? p.Time : 0.34f, Dir = dir };
                    f.FastFall = false;
                    break;
                case "ring":
                    f.Action = new Action { Kind = "ring", Dur = 0.5f, Hits = new[] { 0.12f }, Dir = dir, Radius = p.Radius > 0 ? p.Radius : 115 };
                    break;
                case "spread":
                {
                    int n = p.Count > 0 ? (int)p.Count : 3;
                    float spread = p.Spread > 0 ? p.Spread : 0.42f;
                    for (int i = 0; i < n; i++)
                    {
                        float ang = n == 1 ? 0 : -spread + 2 * spread * i / (n - 1);
                        AddProjectile(s, f, "star", dir, ang, p.Speed > 0 ? p.Speed : 430, p.Range > 0 ? p.Range : 330, st.SkillPower, p.Radius > 0 ? p.Radius : 12, p.Kb > 0 ? p.Kb : 330, p.Angle);
                    }
                    f.Action = new Action { Kind = "cast", Dur = 0.25f, Dir = dir };
                    break;
                }
            }
            s.Events.Add(new SimEvent { Type = "skill", Side = f.Side, Id = f.Id, Kind = ch.Skill.Type, X = f.X, Y = f.Y, Nx = dir });
        }

        static void ProgressAction(BattleState s, Fighter f, float dt)
        {
            var a = f.Action;
            var ch = f.Def;
            var st = ch.Stats;
            a.T += dt;
            var foe = OpponentOf(s, f.Side);

            while (a.Hi < a.Hits.Length && a.T >= a.Hits[a.Hi])
            {
                a.Hi++;
                if (foe == null) continue;
                var np = ch.Normal.P;
                if (a.Kind == "punch")
                {
                    if (InMeleeReach(f, foe, st.AttackRange, a.Dir)) Hit(s, f.Side, foe, st.Attack, np.Kb > 0 ? np.Kb : 200, np.Angle, a.Dir, "punch");
                }
                else if (a.Kind == "beam")
                {
                    float w = np.Width > 0 ? np.Width : 6;
                    float by = f.Y - BodyH * 0.55f;
                    float bx0 = f.X + a.Dir * HW * 0.6f;
                    float bx1 = bx0 + a.Dir * a.Len;
                    if (RectHitsBody(MathF.Min(bx0, bx1), by - w, MathF.Max(bx0, bx1), by + w, foe))
                        Hit(s, f.Side, foe, st.Attack, np.Kb > 0 ? np.Kb : 120, np.Angle, a.Dir, "beam");
                }
                else if (a.Kind == "ring")
                {
                    var p = ch.Skill.P;
                    float dx = foe.X - f.X, dy = foe.Y - f.Y;
                    if (Len(dx, dy) <= a.Radius + HW)
                        Hit(s, f.Side, foe, st.SkillPower, p.Kb > 0 ? p.Kb : 500, p.Angle, MathF.Abs(dx) < 1 ? f.Dir : Sign(dx), "ring");
                }
            }

            if (a.Kind == "dash")
            {
                var p = ch.Skill.P;
                if (!a.Struck && foe != null && BodiesTouch(f, foe, 8))
                {
                    a.Struck = true; // 当たっても当たらなくても、1 回の突進で判定は 1 度だけ
                    Hit(s, f.Side, foe, st.SkillPower, p.Kb, p.Angle, a.Dir, "dash");
                }
                if (a.T >= a.Dur) f.Vx *= 0.35f;
            }
            if (a.T >= a.Dur) f.Action = null;
        }

        static bool InMeleeReach(Fighter f, Fighter foe, float range, int dir)
        {
            float xa = f.X, xb = f.X + dir * (HW + range);
            return RectHitsBody(MathF.Min(xa, xb), f.Y - BodyH - 8, MathF.Max(xa, xb), f.Y + 6, foe);
        }

        static bool RectHitsBody(float x0, float y0, float x1, float y1, Fighter t) =>
            t.X + HW > x0 && t.X - HW < x1 && t.Y > y0 && t.Y - BodyH < y1;

        static bool BodiesTouch(Fighter a, Fighter b, float pad) =>
            MathF.Abs(a.X - b.X) < BodyW + pad && MathF.Abs(a.Y - b.Y) < BodyH + pad;

        static bool CircleHitsBody(float cx, float cy, float r, Fighter t)
        {
            float nx = Clamp(cx, t.X - HW, t.X + HW);
            float ny = Clamp(cy, t.Y - BodyH, t.Y);
            return Len(cx - nx, cy - ny) <= r;
        }

        // ---- 弾 ------------------------------------------------------------
        static void AddProjectile(BattleState s, Fighter f, string kind, int dir, float tilt, float speed, float maxDist, float dmg, float radius, float kb, float angle)
        {
            s.Projectiles.Add(new Projectile
            {
                Id = s.NextId++, Side = f.Side, Kind = kind, Cid = f.Id,
                X = f.X + dir * HW, Y = f.Y - BodyH * 0.55f,
                Vx = MathF.Cos(tilt) * dir * speed, Vy = MathF.Sin(tilt) * speed,
                MaxDist = maxDist, Dmg = dmg, Radius = radius, Kb = kb, Angle = angle,
            });
        }

        static void UpdateProjectiles(BattleState s, float dt)
        {
            var keep = new List<Projectile>();
            foreach (var pr in s.Projectiles)
            {
                var foe = OpponentOf(s, pr.Side);
                pr.X += pr.Vx * dt;
                pr.Y += pr.Vy * dt;
                pr.Travel += Len(pr.Vx, pr.Vy) * dt;
                bool hitsRoom = pr.X <= Room.left || pr.X >= Room.right || pr.Y <= Room.top || pr.Y >= Room.bottom;
                if (pr.Travel >= pr.MaxDist || hitsRoom)
                {
                    s.Events.Add(new SimEvent { Type = "fizzle", Side = pr.Side, Kind = pr.Kind, X = pr.X, Y = pr.Y });
                    continue;
                }
                if (foe != null && !foe.Down && CircleHitsBody(pr.X, pr.Y, pr.Radius, foe))
                {
                    if (Hit(s, pr.Side, foe, pr.Dmg, pr.Kb, pr.Angle, Sign(pr.Vx), pr.Kind)) continue;
                }
                keep.Add(pr);
            }
            s.Projectiles = keep;
        }

        // ---- 被弾 ----------------------------------------------------------
        // 当たったら true。無敵中・倒れている相手には当たらない
        public static bool Hit(BattleState s, int bySide, Fighter target, float dmg, float kb, float angle, int dir, string kind)
        {
            if (target == null || target.Down || target.Invuln > 0) return false;
            var m = MemberOf(s, target);
            if (m.Hp <= 0) return false;
            // 属性の相性：攻める側が得意な属性なら AdvantageMult 倍。0.01 の単位に丸めて誤差を消す
            var attacker = s.Sides[bySide].Fighter;
            float mult = attacker != null ? Characters.AffinityMultiplier(attacker.Def.Element, target.Def.Element) : 1;
            float baseDmg = dmg;
            dmg = MathF.Round(dmg * mult * 100) / 100;
            float before = m.Hp;
            m.Hp = MathF.Max(0, m.Hp - dmg);
            target.Invuln = Invuln;
            target.HitT = 0.18f;
            float power = 0;
            if (kb > 0)
            {
                power = kb * KnockScale(m.Hp);
                target.Vx = dir * power * MathF.Cos(angle * Deg);
                target.Vy = -power * MathF.Sin(angle * Deg);
                if (target.Vy < 0) target.Grounded = false;
                target.StunT = MathF.Min(MaxStun, power * StunPerKb);
                target.FastFall = false;
                target.Action = null;
            }
            s.Events.Add(new SimEvent
            {
                Type = "hit", Side = target.Side, By = bySide, Kind = kind, Id = target.Id,
                X = target.X, Y = target.Y - BodyH / 2, Dmg = dmg, BaseDmg = baseDmg, Adv = mult > 1, Power = power, Nx = dir,
                CrystalsBefore = CrystalsOf(before), CrystalsAfter = CrystalsOf(m.Hp),
            });
            return true;
        }

        static float KnockScale(float hp) => 1 + KbGrowth * (1 - MathF.Max(0, hp) / MaxHp);

        // 地上で重なったときだけ、左右に少しずつ押し分ける
        static void Separate(Fighter a, Fighter b)
        {
            if (a == null || b == null || a.Down || b.Down) return;
            if (!a.Grounded || !b.Grounded || a.StunT > 0 || b.StunT > 0) return;
            if (MathF.Abs(a.Y - b.Y) > 1) return;
            float dx = b.X - a.X;
            float overlap = BodyW - MathF.Abs(dx);
            if (overlap <= 0) return;
            if (MathF.Abs(dx) < 1e-6f) dx = a.Side == 0 ? 1 : -1;
            float push = MathF.Min(2, overlap / 2);
            a.X -= Sign(dx) * push;
            b.X += Sign(dx) * push;
            ClampToRoom(a);
            ClampToRoom(b);
        }

        // 真下にある面（足場か床）の高さ
        public static float GroundBelow(float x, float y)
        {
            float best = Room.bottom;
            foreach (var p in Plats) if (x >= p.X0 && x <= p.X1 && p.Y >= y && p.Y < best) best = p.Y;
            return best;
        }

        // CPU が使う：通常攻撃が届く範囲（JS 版 normalProfile の melee / shot / beam ぶん）
        public struct Profile { public float Reach, Above, Below; public bool Close; }
        public static Profile NormalProfile(CharacterDef ch)
        {
            float R = ch.Stats.AttackRange;
            if (ch.Normal.Type == "melee") return new Profile { Reach = HW * 2 + R, Above = 34, Below = 34, Close = true };
            return new Profile { Reach = HW + R, Above = 34, Below = 34, Close = false };
        }
    }
}
