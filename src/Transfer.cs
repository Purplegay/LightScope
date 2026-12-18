namespace LightScope;

sealed record Strength(int Tone=55,int Color=65,int Saturation=65,int Knee=0,int Split=0,int Protect=25,bool Local=false){
    public static readonly Strength OrangeBlue=new(45,45,50,65,70,35);
}
sealed class Transfer
{
    public readonly StyleProfile Input,Reference;
    public readonly Strength Knobs;
    public readonly int[] Master;
    public readonly int[][] RGB;
    public readonly int Saturation;
    public readonly byte[][] Tables;
    public readonly bool Flat;
    static int[] Axis=>StyleProfile.Axis;
    public readonly bool Edited;
    public Transfer(StyleProfile source,StyleProfile target,Strength knobs,int?[][]? edits=null){
        Edited=edits?.Any(line=>line.Any(p=>p.HasValue))==true;
        Input=source;Reference=target;Knobs=knobs;
        Flat=source.Quantiles[95]-source.Quantiles[5]<16 || target.Quantiles[95]-target.Quantiles[5]<16;
        var values=new double[17];
        for(int j=0;j<17;j++){
            int x=Axis[j];
            double delta=0,weight=0;
            // 分位数在输入亮度轴上局部加权。低纹理底片的重复亮度合并，限制假轮廓。
            for(int q=1;q<100;q++){
                double z=(source.Quantiles[q]-x)/13d;
                double w=Math.Exp(-.5*z*z);
                delta+=w*(target.Quantiles[q]-source.Quantiles[q]);weight+=w;
            }
            double knee=(Bell(x,216,16)-Bell(x,172,24))*knobs.Knee*.22;
            double change=Flat?0:Math.Clamp(delta/Math.Max(weight,.8),-58,58)*knobs.Tone/100;
            values[j]=x+(change+knee)*Guard(x);
        }
        int[] Fit(double[] raw,int channel){
            if(edits!=null)for(int j=1;j<16;j++)if(edits[channel][j] is int y)raw[j]=y;
            return Smooth(raw);
        }
        Master=Fit(values,0);
        var map=Model.Table(Axis,Master);
        var shifts=new double[3][] {new double[17],new double[17],new double[17]};
        double ds=0,support=0;
        for(int j=0;j<17;j++){
            int x=Axis[j];
            int inputIndex=Enumerable.Range(0,17).MinBy(i=>Math.Abs(Master[i]-x));
            var before=source.Swatches[inputIndex];var after=target.Swatches[j];
            int[] first=[map[before.R],map[before.G],map[before.B]],second=[after.R,after.G,after.B];
            double dc=second.Average()-first.Average();
            double coverage=Math.Min(1,Math.Min(source.Support[inputIndex],target.Support[j])*150);
            ds+=coverage*(target.Chroma[j]-source.Chroma[inputIndex]);support+=coverage;
            for(int k=0;k<3;k++){
                double difference=Math.Clamp(second[k]-first[k]-dc,-40,40);
                double split=(k switch{0=>16,1=>1,_=>-19})*Bell(x,74,43)
                           +(k switch{0=>-13,1=>-2,_=>20})*Bell(x,175,32);
                shifts[k][j]=difference*coverage*knobs.Color/100+split*knobs.Split/100;
            }
        }
        RGB=shifts.Select((channel,k)=>Fit(Axis.Select((x,i)=>{
            double smoothed=(channel[Math.Max(i-1,0)]+channel[i]*2+channel[Math.Min(i+1,16)])/4;
            return x+smoothed*Guard(x);
        }).ToArray(),k+1)).ToArray();
        Saturation=(int)Math.Round(Math.Clamp(ds/Math.Max(support,1)*1.5,-35,35)*knobs.Saturation/100);
        Tables=RGB.Select(ch=>{
            var lut=Model.Table(Axis,ch);return map.Select(v=>lut[v]).ToArray();
        }).ToArray();
    }
    static double Bell(double x,double center,double width)=>Math.Exp(-.5*Math.Pow((x-center)/width,2));
    static double Guard(int x)=>Math.Clamp(Math.Min(x,255-x)/36d,0,1);
    static int[] Smooth(double[] raw){
        var result=new int[17];
        for(int j=1;j<16;j++){
            int lower=Math.Max(4*j,result[j-1]+4);
            int upper=Math.Min(255-(16-j)*4,result[j-1]+40);
            result[j]=Math.Clamp((int)Math.Round(raw[j]),lower,upper);
        }
        result[16]=255;
        for(int j=15;j>0;j--)result[j]=Math.Max(result[j],result[j+1]-40);
        return result;
    }
    public Color Apply(Color c){
        int r=Tables[0][c.R],g=Tables[1][c.G],b=Tables[2][c.B];
        double neutral=(Math.Min(r,Math.Min(g,b))+Math.Max(r,Math.Max(g,b)))*.5;
        double sat=1+Saturation/100d;
        byte Channel(int v)=>StyleProfile.Clip(neutral+sat*(v-neutral));
        return Color.FromRgb(Channel(r),Channel(g),Channel(b));
    }
    public static double Slope(int[] v,int j)=>(v[j+1]-v[j])/(double)(Axis[j+1]-Axis[j]);
    public string Slopes(){
        int j=Enumerable.Range(0,16).MaxBy(i=>Slope(Master,i));
        int k=Enumerable.Range(0,16).MinBy(i=>Slope(Master,i));
        return $"最陡 {Axis[j]}–{Axis[j+1]} ×{Slope(Master,j):F2}    最平 {Axis[k]}–{Axis[k+1]} ×{Slope(Master,k):F2}";
    }
}
