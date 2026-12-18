using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using V=System.Numerics.Vector3;
namespace LightScope;
static class RigPack
{
    sealed record Setting(bool Enabled,int Angle,double Distance,double Height,int Width,double EV,int Kelvin);
    static string Settings(Fixture[] lamps)=>JsonSerializer.Serialize(lamps.Select(f=>
        new Setting(f.On,f.Angle,f.Reach,f.Height,f.Size,f.Stops,f.Kelvin)),new JsonSerializerOptions{WriteIndented=true});
    public static Fixture[] Load(string file,Fixture[] baseline){
        if(new FileInfo(file).Length>32768)throw new InvalidDataException("灯位文件过大。");
        var values=JsonSerializer.Deserialize<Setting[]>(File.ReadAllText(file));
        if(values==null||values.Length!=4)throw new InvalidDataException("需要四个灯位。");
        return values.Select((v,i)=>{
            if(v==null||v.Angle is <-180 or >180||v.Distance is <.5 or >2.5||v.Height is <.6 or >3.5||
                v.Width is <15 or >180||v.EV is <-5 or >3||v.Kelvin is <2600 or >8500)
                throw new InvalidDataException("灯位参数超出范围。");
            return new Fixture(baseline[i].Name,v.Enabled,v.Angle,v.Distance,v.Height,v.Width,v.EV,v.Kelvin);
        }).ToArray();
    }
    public static string Blender(Fixture[] lamps){
        static float[] XYZ(V p)=>[p.X,p.Y,p.Z];
        var emitters=lamps.Select((l,i)=>new object[]{i,XYZ(l.Position),l.Size*.01,80*l.Energy,XYZ(l.Tint)})
            .Where(e=>lamps[(int)e[0]].On);
        var body=LightPreview.Body.Select(b=>new object[]{XYZ(b.Centre),XYZ(b.Radii),b.Gray});
        // 只写入程序生成的数字数组，绝不把照片路径或 JSON 原文作为命令。
        return $$"""
import bpy, bmesh
from mathutils import Vector
lights = {{JsonSerializer.Serialize(emitters)}}
body = {{JsonSerializer.Serialize(body)}}
scene = bpy.data.scenes.new("LightScope Studio")
scene.render.engine = "CYCLES"
scene.cycles.samples = 48
scene.render.resolution_x = 900
scene.render.resolution_y = 1000
scene.render.resolution_percentage = 100
scene.unit_settings.system = 'METRIC'
scene.world = bpy.data.worlds.new("LightScope World")
scene.world.use_nodes = True
for node in scene.world.node_tree.nodes:
    if node.type == 'BACKGROUND':
        node.inputs['Strength'].default_value = 0.035
def place(name, data, location, aim=None):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = location
    if aim is not None:
        obj.rotation_euler = (Vector(aim) - Vector(location)).to_track_quat('-Z', 'Y').to_euler()
    return obj
eye = (0,0,1.55)
cam = bpy.data.cameras.new('Portrait')
cam.lens = 185
cam.clip_start = 0.01
scene.camera = place('Portrait', cam, (0,-2.5,1.55), (0,0,1.505))
for n, pos, size, power, tint in lights:
    label = ['Key','Fill','Rim','Hair'][n]
    box = bpy.data.lights.new(label, type='AREA')
    box.shape = 'SQUARE'
    box.size = size
    box.energy = power
    box.color = tint
    place(label, box, pos, eye)
for j, (pos, radii, gray) in enumerate(body):
    mesh = bpy.data.meshes.new("Study mesh")
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=32, radius=1.0)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = place('Study %02d' % j, mesh, pos)
    obj.scale = radii
    mat = bpy.data.materials.new("Neutral")
    mat.diffuse_color = (gray, gray, gray, 1)
    mat.use_nodes = True
    for node in mat.node_tree.nodes:
        if node.type == 'BSDF_PRINCIPLED':
            node.inputs['Base Color'].default_value = (gray,gray,gray,1)
            node.inputs['Roughness'].default_value = 0.67
    mesh.materials.append(mat)
if bpy.context.window:
    bpy.context.window.scene = scene
print('LightScope ready:', scene.name)
""";
    }
    public static void Launch(string exe,Fixture[] lamps){
        if(!string.Equals(Path.GetFileName(exe),"blender.exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(exe))
            throw new InvalidDataException("请选择已安装的 blender.exe。");
        var launch=new ProcessStartInfo(exe){UseShellExecute=false};
        launch.ArgumentList.Add("--factory-startup");
        launch.ArgumentList.Add("--python-expr");
        launch.ArgumentList.Add(Blender(lamps));
        Process.Start(launch)?.Dispose();
    }
    public static void Save(string path,Study study,RigHint hint,Fixture[] lamps,string origin){
        var diagram=RigPlan.Sheet(lamps);
        var preview=LightPreview.Draw(lamps,6);
        using var zip=ZipFile.Open(path,ZipArchiveMode.Create);
        void SaveFile(string name,Action<Stream> write){
            using var s=zip.CreateEntry(name).Open();write(s);
        }
        void TextFile(string name,string body)=>SaveFile(name,s=>s.Write(Encoding.UTF8.GetBytes(body)));
        SaveFile("Lighting.png",s=>MatchPackage.Png(s,diagram));
        SaveFile("Preview.png",s=>MatchPackage.Png(s,preview));
        TextFile("LightScope.json",Settings(lamps));
        TextFile("Studio.py",Blender(lamps));
        if(hint.Face is FaceReading face){
            TextFile("面部测光.txt",face.Report());
            SaveFile("FaceNormals.png",s=>MatchPackage.Png(s,face.Surface.Map));
        }
        TextFile("复拍步骤.txt",$"""
LightScope 1.7    {origin}
{study.Info}
参考区域的亮度证据与初始建议
{hint.Evidence}
{hint.Softness}

当前布置（以这部分及 Lighting.png 为准）
{string.Join("\n",lamps.Select(l=>l.On?l.Summary:l.Name+"  关闭"))}
正对人物，左右按相机画面。人物眼高 1.55 m，离相机 2.50 m。灯均瞄准眼位。距离指地面水平距离，俯角为负时向上照。方箱尺寸是边长。
先只开主灯，在眼睛处测光，观察鼻影方向与眼神光。亮暗过渡太硬就靠近或扩大柔光面。改变距离后重新测光。
逐盏打开补灯、轮廓灯与发灯。补灯过强时每次降低 0.3 EV，直到暗侧层次合适。检查亮边有无溢光，避免灯架或柔光箱挡镜头。
EV 为相同灯具基准的相对输出，非脸部实测光比。照片只能提供区域亮度差，材质、妆容、环境反射及后期均会影响判断。灯数、距离、尺寸、色温都是试拍参数。
Preview.png 是简化中性模型的离线近似，未模拟真实肤质、反射布景或相机曝光。色温是相对 5600 K 的示意。
解压后用“读取灯位”打开 LightScope.json。Blender 可选，在脚本工作区打开 Studio.py 并运行，切到新场景后按 F12。脚本不清空已有场景，也不会自动保存。Cycles 灯功率按 0 EV 对应 80 W 的渲染起点设置，不能直接换算闪光灯焦耳。
""");
    }
    public static int Run(string[] args){
        if(args.Length!=3&&args.Length!=7)return 2;
        try{
            var p=Photo.Read(args[1]);var box=Optics.Paper(p);
            if(args.Length==7){
                int[] v=args.Skip(3).Select(int.Parse).ToArray();
                if(v[0]<0||v[1]<0||v[2]<2||v[3]<2||v[0]>p.W-v[2]||v[1]>p.H-v[3])return 2;
                box=new(v[0],v[1],v[2],v[3]);
            }
            var s=Study.Create(p,box);var hint=RigHint.Infer(s);
            Save(args[2],s,hint,hint.Lights,"参考图估算");return 0;
        }catch(Exception ex){Console.Error.WriteLine(ex.Message);return 1;}
    }
}
