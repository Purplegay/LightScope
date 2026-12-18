namespace LightScope;

sealed record Model(string Name,int[] Points,double Error,string Detail)
{
    public static readonly int[] X=[0,32,64,96,128,160,192,224,255];
    public static byte[] Table(int[] y)=>Table(X,y);
    public static byte[] Table(int[] axis,int[] y){
        int last=axis.Length-1;
        // 单调三次 Hermite 插值，避免陡峭节点间的过冲和反色。
        double[] d=new double[last],m=new double[last+1];
        for(int j=0;j<last;j++) d[j]=(y[j+1]-y[j])/(double)(axis[j+1]-axis[j]);
        m[0]=d[0];m[last]=d[last-1];
        for(int j=1;j<last;j++) m[j]=d[j]*d[j-1]<=0?0:2*d[j]*d[j-1]/(d[j]+d[j-1]);
        var lut=new byte[256];
        for(int j=0;j<last;j++){
            int h=axis[j+1]-axis[j];
            for(int i=axis[j];i<=axis[j+1];i++){
                double t=(i-axis[j])/(double)h,u=1-t;
                double value=u*u*(1+2*t)*y[j]+t*t*(1+2*u)*y[j+1]+h*t*u*(u*m[j]-t*m[j+1]);
                lut[i]=(byte)Math.Clamp(Math.Round(value),0,255);
            }
        }
        return lut;
    }

    public static List<Model> Estimate(Photo p){
        int[] q=[1,5,15,30,50,70,85,95,99];
        var values=q.Select(i=>p.Quantile(i/100d)).ToArray();
        var options=new List<Model>();
        void Candidate(string name,int[] shape){
            double error=double.MaxValue;
            int[] best=X;
            for(int amount=4;amount<=14;amount++){
                var points=X.Select((x,i)=>Math.Clamp(x+(shape[i]-x)*amount/10,0,255)).ToArray();
                if(points.Zip(points.Skip(1)).Any(t=>t.First>t.Second)) continue;
                // 假设输入的九个分位点等距。只比较归一化形状，隔离整体抬黑压白。
                double cost=0;
                for(int i=1;i<8;i++){
                    double target=values[0]+(values[8]-values[0])*(points[i]-points[0])/(double)(points[8]-points[0]);
                    cost+=Math.Pow(target-values[i],2);
                }
                if(cost<error){error=cost;best=points;}
            }
            options.Add(new(name,best,Math.Sqrt(error/7),""));
        }
        Candidate("直线",X);
        Candidate("S 形",[0,17,43,79,128,178,214,239,255]);
        Candidate("倒 S",[0,48,81,110,128,146,175,208,255]);
        Candidate("双倒 S",[0,44,64,84,128,172,192,212,255]);
        Candidate("双 S",[0,20,64,108,128,148,192,236,255]);
        Candidate("柔和高光",[0,35,70,105,140,175,205,224,234]);
        Candidate("抬黑收白",[20,35,57,92,128,165,201,225,239]);
        return options.OrderBy(o=>o.Error).ToList();
    }

    public static Model Fit(Photo input,Photo output){
        if(input.W!=output.W || input.H!=output.H) throw new Exception("两张照片的分析尺寸不同。请使用构图、尺寸和方向完全一致的原片与成片。");
        var counts=new int[9,511];
        int[] weights=new int[9],points=new int[9];
        for(int i=0;i<input.Y.Length;i++){
            int j=(Photo.Encode(input.Y[i])+16)/32;
            counts[j,255+Photo.Encode(output.Y[i])-Photo.Encode(input.Y[i])]++;
            weights[j]++;
        }
        int last=-1,covered=0;
        for(int j=0;j<9;j++){
            if(weights[j]<Math.Max(1,input.Y.Length/1000)) continue;
            int n=0;
            for(int k=0;k<511;k++) if((n+=counts[j,k])*2>=weights[j]) {points[j]=Math.Clamp(X[j]+k-255,0,255);break;}
            if(last>=0 && points[j]<points[last]-10) throw new Exception("亮度映射出现明显反转，请检查照片对齐或局部调整。");
            if(last>=0) points[j]=Math.Max(points[last],points[j]);
            for(int k=last+1;k<j;k++) points[k]=last<0?Math.Max(0,points[j]+X[k]-X[j]):
                points[last]+(points[j]-points[last])*(X[k]-X[last])/(X[j]-X[last]);
            last=j;covered++;
        }
        if(covered<4) throw new Exception("有效亮度区间不足 4 段，不能可靠拟合。");
        for(int k=last+1;k<9;k++) points[k]=Math.Min(255,points[last]+X[k]-X[last]);
        var lut=Table(points);
        double error=0;
        for(int i=0;i<input.Y.Length;i++) error+=Math.Abs(lut[Photo.Encode(input.Y[i])]-Photo.Encode(output.Y[i]));
        return new("双图拟合",points,error/input.Y.Length,$"原片 → 成片  ·  覆盖 {covered}/9 段");
    }

    public static BitmapSource Preview(Photo source,int[] points,int[][]? rgb=null){
        var map=Table(points);
        var pixels=new byte[source.Bgr.Length];
        // 在亮度上应用拟合结果。保留 RGB 比例，超出色域时向等亮灰色收缩。
        Parallel.For(0,source.H,j=>{
            for(int i=j*source.W;i<(j+1)*source.W;i++){
                int code=Photo.Encode(source.Y[i]);
                int k=4*i;
                if(map[code]==code){Buffer.BlockCopy(source.Bgr,k,pixels,k,4);continue;}
                double target=Photo.Linear[map[code]];
                double gain=source.Y[i]>0?target/source.Y[i]:0;
                double high=Photo.Linear[Math.Max(source.Bgr[k],Math.Max(source.Bgr[k+1],source.Bgr[k+2]))]*gain;
                double chroma=high<=1?1:(1-target)/(high-target);
                for(int c=0;c<3;c++){
                    double value=source.Y[i]>0?Photo.Linear[source.Bgr[k+c]]*gain:target;
                    pixels[k+c]=(byte)Photo.Encode(target+chroma*(value-target));
                }
            }
        });
        if(rgb!=null){
            var maps=rgb.Select(Table).ToArray();
            for(int i=0;i<pixels.Length;i+=4)for(int c=0;c<3;c++)pixels[i+c]=maps[2-c][pixels[i+c]];
        }
        return source.Bitmap(pixels);
    }
}
