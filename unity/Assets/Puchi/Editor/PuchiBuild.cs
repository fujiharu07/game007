// ぷちはじき Unity 試作 — batchmode から呼ぶ準備とビルド
//   Unity -batchmode -quit -projectPath unity -executeMethod Puchi.EditorTools.PuchiBuild.WebGL
//   Unity -batchmode -quit -projectPath unity -executeMethod Puchi.EditorTools.PuchiBuild.Mac
// どちらも先に Setup()（材質・ポストエフェクト設定・シーンを作る）を通す。
using System.IO;
using System.Linq;
using Puchi.Game;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Puchi.EditorTools
{
    public static class PuchiBuild
    {
        const string Res = "Assets/Puchi/Resources";
        const string ScenePath = "Assets/Puchi/Main.unity";

        [MenuItem("Puchi/Setup")]
        public static void Setup()
        {
            Directory.CreateDirectory(Res);
            Mat("PuchiSpriteLit", "Universal Render Pipeline/2D/Sprite-Lit-Default");
            Mat("PuchiSpriteUnlit", "Universal Render Pipeline/2D/Sprite-Unlit-Default");
            Mat("PuchiAdditive", "Puchi/Additive");
            Volume();
            Scene();
            PlayerSettings.companyName = "game007";
            PlayerSettings.productName = "PuchiHajiki Unity";
            PlayerSettings.defaultWebScreenWidth = 1280;
            PlayerSettings.defaultWebScreenHeight = 720;
            PlayerSettings.runInBackground = true;
            // GitHub Pages は Content-Encoding を付けないので、圧縮したファイルをローダー側で展開させる
            PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Gzip;
            PlayerSettings.WebGL.decompressionFallback = true;
            PlayerSettings.WebGL.dataCaching = true;
            PlayerSettings.WebGL.showDiagnostics = false;
            PlayerSettings.WebGL.template = "PROJECT:Puchi";
            AssetDatabase.SaveAssets();
            Debug.Log("[PuchiBuild] setup done");
        }

        static void Mat(string name, string shader)
        {
            string path = $"{Res}/{name}.mat";
            var sh = Shader.Find(shader);
            if (sh == null) throw new System.Exception("shader not found: " + shader);
            var m = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (m == null)
            {
                m = new Material(sh);
                AssetDatabase.CreateAsset(m, path);
            }
            m.shader = sh;
            EditorUtility.SetDirty(m);
        }

        static void Volume()
        {
            string path = $"{Res}/PuchiVolume.asset";
            var p = AssetDatabase.LoadAssetAtPath<VolumeProfile>(path);
            if (p == null)
            {
                p = ScriptableObject.CreateInstance<VolumeProfile>();
                AssetDatabase.CreateAsset(p, path);
            }
            foreach (var c in p.components.ToList()) Object.DestroyImmediate(c, true);
            p.components.Clear();
            // 光る物（加算の粒・ビーム・弾）がにじむ Bloom と、まわりを少し落とすビネット
            var bloom = p.Add<Bloom>(true);
            bloom.threshold.Override(0.85f);
            bloom.intensity.Override(1.3f);
            bloom.scatter.Override(0.72f);
            bloom.tint.Override(new Color(1f, 0.92f, 0.85f));
            var vig = p.Add<Vignette>(true);
            vig.intensity.Override(0.3f);
            vig.smoothness.Override(0.45f);
            vig.color.Override(new Color(0.08f, 0.03f, 0.15f));
            var ca = p.Add<ColorAdjustments>(true);
            ca.saturation.Override(0f);
            ca.contrast.Override(6f);
            foreach (var c in p.components)
            {
                c.name = c.GetType().Name;
                AssetDatabase.AddObjectToAsset(c, p);
            }
            EditorUtility.SetDirty(p);
            AssetDatabase.SaveAssets();
        }

        static void Scene()
        {
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            new GameObject("Boot").AddComponent<GameBoot>();
            EditorSceneManager.SaveScene(scene, ScenePath);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
        }

        static void Build(BuildTarget target, BuildTargetGroup group, string outPath)
        {
            Setup();
            if (EditorUserBuildSettings.activeBuildTarget != target) EditorUserBuildSettings.SwitchActiveBuildTarget(group, target);
            var opts = new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = outPath,
                target = target,
                targetGroup = group,
                options = BuildOptions.None,
            };
            var report = BuildPipeline.BuildPlayer(opts);
            var s = report.summary;
            int errors = report.steps.Sum(st => st.messages.Count(m => m.type == LogType.Error || m.type == LogType.Exception));
            Debug.Log($"[PuchiBuild] result={s.result} target={target} errors={s.totalErrors} errorMessages={errors} warnings={s.totalWarnings} size={s.totalSize} time={s.totalTime} out={outPath}");
            if (s.result != BuildResult.Succeeded) EditorApplication.Exit(1);
        }

        public static void WebGL() => Build(BuildTarget.WebGL, BuildTargetGroup.WebGL, Path.GetFullPath("../unity-web"));
        public static void Mac() => Build(BuildTarget.StandaloneOSX, BuildTargetGroup.Standalone, Path.GetFullPath("Builds/mac/PuchiHajiki.app"));
    }
}
