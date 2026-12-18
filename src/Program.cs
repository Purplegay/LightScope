namespace LightScope;

static class Program
{
    [STAThread]
    public static int Main(string[] args){
        var app=new Application();
        if(args.Length>0 && args[0] is "--face-rig" or "--face-view")return FaceCommand.Run(args);
        if(args.Length>0 && args[0]=="--rig")return RigPack.Run(args);
        if(args.Length>0 && args[0]=="--visionlog")return VisionPack.Run(args);
        if(args.Length==2 && args[0]=="--self-test") return Checks.Run(args[1]);
        if(args.Length>=12 && args[0]=="--analyze") return Shell.Analyze(args);
        if(args.Length>0 && args[0] is "--transfer" or "--transfer-split")return args.Length<4?2:MatchPackage.Run(args);
        if(args.Length>=4 && args[0]=="--series")return Portfolio.Run(args);
        var shell=new Shell();
        if(args.Length>=1 && args.All(File.Exists)) shell.Loaded+=(_,_)=>shell.OpenMany(args);
        return app.Run(shell);
    }
}

static class Sample
{
    // 可复测的合成侧光场景，颜色按线性光相加。
    public static Photo Create(){
        const int w=1440,h=960;
        var pixels=new byte[w*h*4];
        var random=new Random(123);
        double Soft(double d,double width)=>Math.Clamp(.5+d/width,0,1);
        double Bell(double x,double y)=>Math.Exp(-x*x-y*y);
        for(int j=0;j<h;j++)for(int i=0;i<w;i++){
            double x=i/(double)w,y=j/(double)w;
            double r,g,b;
            double window=x-y*.73;
            double beam=Soft(window+.27,.05)*Soft(.46-window,.05)*(1-.94*Soft(.026-Math.Abs(window-.04),.045));
            double glow=Bell((x-.23)/.42,(y-.08)/.62);
            double wall=(.09+.85*beam)*glow;
            r=.012+wall*.23;g=.031+wall*.26;b=.034+wall*.23;
            if(y>.465){
                double ground=(.23+.74*Soft(.46-window,.13))*Bell((x-.08)/.65,(y-.6)/.6);
                ground*=1-.81*Bell((x-.73)/.28,(y-.53)/.056);
                ground*=1-.95*Bell((x-.45)/.15,(y-.517)/.02);
                r=.023+.45*ground;g=.032+.31*ground;b=.033+.21*ground;
            }
            double u=(x-.788)/.091;
            if(Math.Abs(u)<1){
                double v=Math.Sqrt(1-u*u),top=.235-.018*v;
                if(y>=top && y<=.505+.018*v){
                    double light=Soft(.28-u,.74)*(.9-.6*y);
                    if(y<.235+.018*v)light=.85;
                    r=.016+.49*light;g=.04+.53*light;b=.045+.47*light;
                }
            }
            double nx=(x-.45)/.22,ny=(y-.30)/.22,t=1-nx*nx-ny*ny;
            if(t>=0){
                double z=Math.Sqrt(t);
                double lambert=-.79*nx-.52*ny+.32*z;
                double diffuse=.5*(Math.Sqrt(lambert*lambert+.027)+lambert);
                double shine=.31*Math.Pow(Math.Max(0,-.486*nx-.32*ny+.813*z),25);
                double edge=Math.Pow(1-z,3)*Math.Max(0,nx);
                double bounce=Math.Pow(Math.Max(0,ny),4);
                r=.036+.8*diffuse+shine+.21*bounce+.05*edge;
                g=.012+.241*diffuse+.76*shine+.06*bounce+.076*edge;
                b=.012+.089*diffuse+.51*shine+.028*bounce+.075*edge;
            }
            double grain=(random.NextDouble()-.5)*.024+1;
            int k=(j*w+i)*4;
            pixels[k]=(byte)Photo.Encode(b*grain);pixels[k+1]=(byte)Photo.Encode(g*grain);
            pixels[k+2]=(byte)Photo.Encode(r*grain);pixels[k+3]=255;
        }
        return new Photo(w,h,pixels,"午后 · 侧光静物","内置合成示例");
    }
}
