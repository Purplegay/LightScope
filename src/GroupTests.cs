namespace LightScope;
static class GroupTests{
    public static void Run(string folder,StreamWriter log){
        void Test(bool ok,string text){
            if(!ok)throw new Exception(text);
            log.WriteLine("PASS "+text);
        }
        byte[] pixels=Enumerable.Repeat((byte)255,400*400*4).ToArray();
        for(int y=60;y<340;y++)for(int x=60;x<340;x++)
            for(int c=0;c<3;c++)pixels[(y*400+x)*4+c]=(byte)(20+x/2);
        var pic=new Photo(400,400,pixels,"参考","sRGB");
        Test(Optics.Paper(pic)==new Int32Rect(60,60,280,280),"white matte and inner area");
        var region=Study.Create(pic,Optics.Paper(pic));
        var reading=Reading.Measure(region);
        Test(reading.Gradient=="右" && reading.Levels[2]==119,"gradient orientation and local median");
        Test(Math.Abs(Lab.From(Colors.White).L-100)<.01 && Lab.From(Colors.Blue).B < -90,"Lab D65");
        Test(Optics.Blur(Enumerable.Repeat((byte)124,25).ToArray(),5,5,8).All(x=>x==124),"bounded filter edges");
        for(int k=0;k<Optics.Modes.Length;k++)Test(Optics.View(pic,k,new Zones()).PixelWidth==400,Optics.Modes[k]);
        for(int k=0;k<4;k++)Test(Scopes.Draw(pic,k).PixelWidth==480,"scope "+k);
        var cube=new MemoryStream();Scopes.Lut(cube,Model.X);
        var text=System.Text.Encoding.UTF8.GetString(cube.ToArray()).Split('\n',StringSplitOptions.RemoveEmptyEntries);
        Test(text.Length==35939 && text[3].StartsWith("0.0312500 0.0000000") && text[^1].StartsWith("1.0000000 1.0000000 1.0000000"),"LUT dimension and order");
        var channels=new[]{Model.X.Select(x=>Math.Min(255,x+10)).ToArray(),Model.X,Model.X};
        var data=new byte[pixels.Length];Model.Preview(pic,Model.X,channels).CopyPixels(data,1600,0);
        int i=(100*400+100)*4;
        Test(data[i]==70&&data[i+1]==70&&data[i+2]==80,"red only edit");
        var frame=new JpegBitmapEncoder();
        frame.Frames.Add(BitmapFrame.Create(pic.Original));
        using var raw=new MemoryStream();raw.Write(new byte[42]);frame.Save(raw);
        Test(Camera.Embedded(raw).PixelHeight==400,"embedded JPEG inside fixture");
        string path=Path.Combine(folder,"series.jpg");File.WriteAllBytes(path,raw.ToArray()[42..]);
        var group=Portfolio.Load([path,path,Path.Combine(folder,"sRGB-EXIF6.jpg"),Path.Combine(folder,"missing.png")]);
        Test(group.Items.Count==2 && group.Skipped.Count==2 && group.Summary().Contains("有效 2"),"dedup and malformed input isolation");
    }
}
