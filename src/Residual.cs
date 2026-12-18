namespace LightScope;

sealed record Residual(byte[] Up,byte[] Down,int Positive,int Negative,int Threshold)
{
    public static Residual Compare(Photo input,Photo output,int[] nodes){
        var table=Model.Table(nodes);
        int n=input.Y.Length;
        var differences=new short[n];
        var hist=new int[256];
        for(int i=0;i<n;i++){
            int change=Photo.Encode(output.Y[i])-table[Photo.Encode(input.Y[i])];
            differences[i]=(short)change;
            hist[Math.Abs(change)]++;
        }
        int median=0,count=hist[0];
        while(count*2<n)count+=hist[++median];
        int threshold=Math.Max(5,median*2);
        var up=new byte[n];var down=new byte[n];
        int positive=0,negative=0;
        for(int i=0;i<n;i++){
            int d=differences[i];
            if(Math.Abs(d)<=threshold)continue;
            byte weight=(byte)Math.Min(255,8*(Math.Abs(d)-threshold));
            if(d>0){up[i]=weight;positive++;}else{down[i]=weight;negative++;}
        }
        return new(up,down,positive,negative,threshold);
    }
    public string Summary=>$"扣除原片全局亮度拟合后，残差超过 {Threshold} 级的提亮区 {Positive/(double)Up.Length:P2}，压暗区 {Negative/(double)Up.Length:P2}。差异也可能来自错位、色彩处理、降噪或压缩，不能认定是手工蒙版。";
    public BitmapSource Map(Photo p,bool brighten){
        var bitmap=BitmapSource.Create(p.W,p.H,96,96,PixelFormats.Gray8,null,brighten?Up:Down,p.W);
        bitmap.Freeze();return bitmap;
    }
}
