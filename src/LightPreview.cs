using V=System.Numerics.Vector3;
namespace LightScope;

static class LightPreview
{
    public sealed record Volume(V Centre,V Radii,float Gray=.48f){
        public readonly V Inverse=V.One/Radii;
        public bool Blocks(V origin,V dir){
            V o=(origin-Centre)*Inverse, ray=dir*Inverse;
            float t=V.Dot(o,ray);
            if(t>=0)return false;
            float a=ray.LengthSquared();
            if(-t>=a)return false;
            return o.LengthSquared()-t*t/a<.9999f;
        }
    }
    // 共用几何体用于快速试光和 Blender 场景。
    public static readonly Volume[] Body=[
        new(new(0,0,1.58f),new(.098f,.105f,.133f)),
        new(new(0,-.026f,1.514f),new(.080f,.084f,.089f)),
        new(new(0,-.068f,1.474f),new(.053f,.046f,.043f)),
        new(new(0,-.100f,1.544f),new(.015f,.026f,.041f)),
        new(new(0,-.117f,1.527f),new(.018f,.018f,.014f)),
        new(new(-.045f,-.078f,1.532f),new(.037f,.025f,.032f)),
        new(new(.045f,-.078f,1.532f),new(.037f,.025f,.032f)),
        new(new(-.036f,-.087f,1.578f),new(.04f,.019f,.013f)),
        new(new(.036f,-.087f,1.578f),new(.04f,.019f,.013f)),
        new(new(-.038f,-.092f,1.558f),new(.022f,.010f,.008f),.23f),
        new(new(.038f,-.092f,1.558f),new(.022f,.010f,.008f),.23f),
        new(new(0,-.107f,1.492f),new(.032f,.011f,.007f),.29f),
        new(new(-.097f,0,1.534f),new(.018f,.018f,.034f)),
        new(new(.097f,0,1.534f),new(.018f,.018f,.034f)),
        new(new(0,.015f,1.395f),new(.060f,.061f,.116f),.36f),
        new(new(0,.03f,1.256f),new(.243f,.122f,.108f),.3f)];
    const int W=256,H=256;
    readonly record struct Hit(V P,V N,int Object);
    static readonly Hit[] hits=Build();
    static Hit[] Build(){
        var result=new Hit[W*H];
        for(int j=0;j<H;j++)for(int i=0;i<W;i++){
            float x=(i+.5f-W/2)*.485f/W,z=1.745f-(j+.5f)*.485f/H;
            var hit=new Hit(new(x,2,z),V.Zero,-1);
            for(int k=0;k<Body.Length;k++){
                var b=Body[k];
                float u=(x-b.Centre.X)*b.Inverse.X,v=(z-b.Centre.Z)*b.Inverse.Z;
                float t=1-u*u-v*v;if(t<=0)continue;
                float y=b.Centre.Y-MathF.Sqrt(t)*b.Radii.Y;
                if(y>=hit.P.Y)continue;
                var p=new V(x,y,z);
                hit=new(p,V.Normalize((p-b.Centre)*b.Inverse*b.Inverse),k);
            }
            result[j*W+i]=hit;
        }
        return result;
    }
    readonly record struct Emitter(V Position,V Normal,V Power);
    public static BitmapSource Draw(Fixture[] lamps,int steps=4){
        var emitters=new List<Emitter>();
        foreach(var lamp in lamps.Where(l=>l.On)){
            var n=V.Normalize(Fixture.Target-lamp.Position);
            var u=V.Normalize(V.Cross(n,V.UnitZ));var v=V.Cross(n,u);
            for(int i=0;i<steps;i++)for(int j=0;j<steps;j++){
                V delta=(u*((i+.5f)/steps-.5f)+v*((j+.5f)/steps-.5f))*lamp.Size/100f;
                emitters.Add(new(lamp.Position+delta,n,lamp.Tint*(float)(lamp.Energy*3.2/(steps*steps))));
            }
        }
        var samples=emitters.ToArray();var bytes=new byte[W*H*4];
        Parallel.For(0,H,j=>{
            for(int i=j*W;i<(j+1)*W;i++){
                var hit=hits[i];int k=i*4;
                if(hit.Object<0){
                    byte bg=(byte)(43-20*j/H);
                    bytes[k]=bytes[k+1]=bytes[k+2]=bg;continue;
                }
                var light=new V(.007f);
                V origin=hit.P+hit.N*.0002f;
                foreach(var source in samples){
                    V d=source.Position-origin;
                    float dot=V.Dot(d,hit.N);if(dot<=0)continue;
                    float f=-V.Dot(d,source.Normal);if(f<=0)continue;
                    bool blocked=false;
                    for(int l=0;l<Body.Length;l++){
                        if(l!=hit.Object&&Body[l].Blocks(origin,d)){blocked=true;break;}
                    }
                    if(blocked)continue;
                    float sq=d.LengthSquared();
                    light+=source.Power*(dot*f/(sq*sq));
                }
                light*=Body[hit.Object].Gray;
                byte Encode(float v)=>(byte)Photo.Encode(v/(1+v));
                bytes[k]=Encode(light.Z);bytes[k+1]=Encode(light.Y);bytes[k+2]=Encode(light.X);
            }
        });
        var bitmap=BitmapSource.Create(W,H,96,96,PixelFormats.Bgr32,null,bytes,4*W);
        bitmap.Freeze();return bitmap;
    }
}
