namespace LightScope;
static class NumericChecks
{
    static Photo Chart(int w,Func<int,int> code){
        var data=new byte[w*4*10];
        for(int i=0;i<w*10;i++){
            byte value=(byte)code(i%w);
            for(int j=0;j<3;j++)data[i*4+j]=value;
            data[i*4+3]=255;
        }
        return new Photo(w,10,data,"chart","sRGB");
    }
    public static void Verify(string folder,StreamWriter log){
        void Check(bool valid,string name){
            if(!valid)throw new Exception(name);
            log.WriteLine("PASS  "+name);
        }
        var gradient=Chart(256,x=>x);
        var zones=new Zones();
        Check(Math.Abs(gradient.Y[128]-.215861)<1e-5,"128 gray linear light");
        Check(zones.Index(.18)==5 && zones.Index(.36)==6 && zones.Index(.045)==3 && zones.Index(0)==0,"zone reference and EV scale");
        zones.Map(gradient);
        Check(zones.Counts.Sum()==2560 && gradient.Black==10 && gradient.Clipped==10,"all pixels and endpoints accounted for");
        Check(gradient.Bands.Sum(b=>b.N)==2560 && gradient.Bands[3].N==640,"seven bands");
        Check(Band.Describe(Colors.Red).StartsWith("红") && Band.Describe(Colors.Cyan).StartsWith("青") && Band.Describe(Colors.Gray)=="近中性","HSV directions");
        var ramp=Chart(201,x=>Photo.Encode(.12+.4*Math.Clamp((x-50)/100d,0,1)));
        var line=Profile.Measure(ramp,new(0,5),new(200,5),2);
        Check(line.Width is >78 and <82 && Math.Abs(line.Contrast!.Value-Math.Log2(.52/.12))<.03,$"known ramp width {line.Width:F2} px, delta {line.Contrast:F3} EV");
        var reverse=Profile.Measure(ramp,new(200,5),new(0,5),2);
        Check(Math.Abs((reverse.Width-line.Width)!.Value)<.01 && reverse.Contrast==-line.Contrast,"reverse line preserves width");
        Check(Profile.Measure(gradient,new(0,1),new(0,1),0).Width==null,"black and zero length");
        var mixed=Chart(201,x=>x<80?x*3:x<130?8:205);
        Check(Profile.Measure(mixed,new(0,3),new(200,3),0).Reversals,"multiple transitions");
        var models=Model.Estimate(gradient);
        Check(models.Count>=7 && models[0].Error<=models.Last().Error,"rank candidate curves");
        foreach(var m in models){
            var table=Model.Table(m.Points);
            Check(table.Zip(table.Skip(1)).All(p=>p.Second>=p.First) && Enumerable.Range(0,9).All(i=>table[Model.X[i]]==m.Points[i]),"monotonic nodes "+m.Name);
        }
        var known=Model.Table([0,44,64,84,128,172,192,212,255]);
        var after=Chart(256,x=>known[x]);
        var fit=Model.Fit(gradient,after);
        Check(fit.Error<3,$"double inverse S fit MAE {fit.Error:F3}");
        Check(Model.Fit(gradient,gradient).Error==0,"identity fit");
        var same=Residual.Compare(gradient,gradient,Model.X);
        Check(same.Positive+same.Negative==0,"identity residual");
        var painted=Chart(256,x=>x is >=60 and <90?x+25:x is >=150 and <164?x-17:x);
        var changes=Residual.Compare(gradient,painted,Model.X);
        Check(changes.Positive==300 && changes.Negative==140,"local positive and negative separation");
        var section=Study.Create(gradient,new(30,0,170,10));
        Check(section.Local.Quantile(.5)==114,"local median");
        var export=new Recipe(section,new(35,5),new(190,5),Profile.Measure(gradient,new(35,5),new(190,5),1),changes);
        var pathZip=Path.Combine(folder,"test-"+Guid.NewGuid().ToString("N")+".zip");
        export.Export(pathZip,"sample",Model.X);
        using(var archive=System.IO.Compression.ZipFile.OpenRead(pathZip)){
            Check(archive.Entries.Count==15,"paired PS package");
            using var stream=archive.GetEntry("02-selected.acv")!.Open();
            var bytes=new byte[72];stream.ReadExactly(bytes);
            Check(bytes[1]==4 && bytes[3]==4 && bytes[5]==9 && bytes[39]==255 && bytes[41]==255,"ACV master and RGB");
            using var image=archive.GetEntry("提亮残差.png")!.Open();
            using var memory=new MemoryStream();image.CopyTo(memory);memory.Position=0;
            var frame=BitmapDecoder.Create(memory,BitmapCreateOptions.None,BitmapCacheOption.OnLoad).Frames[0];
            Check(frame.PixelWidth==256 && frame.PixelHeight==10,"mask pixel grid");
        }
        var demo=Sample.Create();
        var result=new byte[demo.Bgr.Length];
        Model.Preview(demo,[0,44,64,84,128,172,192,212,255]).CopyPixels(result,demo.W*4,0);
        var preview=new Photo(demo.W,demo.H,result,"result","");
        int max=0;
        for(int i=0;i<demo.Y.Length;i++)max=Math.Max(max,Math.Abs(Photo.Encode(preview.Y[i])-known[Photo.Encode(demo.Y[i])]));
        Check(max<=1,$"color preview luma max error {max}");
        var metadata=new BitmapMetadata("jpg");
        metadata.SetQuery("/app1/ifd/{ushort=274}",(ushort)6);
        var colorContexts=new System.Collections.ObjectModel.ReadOnlyCollection<ColorContext>(
            new List<ColorContext>{new ColorContext(PixelFormats.Bgra32)});
        var tagged=new JpegBitmapEncoder{QualityLevel=97};
        tagged.Frames.Add(BitmapFrame.Create(gradient.Original,null,metadata,colorContexts));
        string taggedPath=Path.Combine(folder,"sRGB-EXIF6.jpg");
        using(var stream=File.Create(taggedPath)) tagged.Save(stream);
        var rotated=Photo.Read(taggedPath);
        log.WriteLine(rotated.Info);
        Check(rotated.W==10 && rotated.H==256 && rotated.Y[0]<.02 && rotated.Y[^1]>.96,"EXIF orientation 6");
        Check(rotated.Info.Contains("ICC") && Math.Abs(rotated.Y[1280]-.215861)<.02,"embedded sRGB profile to sRGB");
        foreach(BitmapEncoder encoder in new BitmapEncoder[]{new JpegBitmapEncoder(),new PngBitmapEncoder(),new BmpBitmapEncoder(),new TiffBitmapEncoder()}){
            string path=Path.Combine(folder,"样本"+encoder.CodecInfo.FileExtensions.Split(',')[0]);
            encoder.Frames.Add(BitmapFrame.Create(gradient.Original));
            using(var stream=File.Create(path))encoder.Save(stream);
            var loaded=Photo.Read(path);
            Check(loaded.W==256 && loaded.H==10 && Math.Abs(loaded.Y[128]-.215861)<.02,"decode "+encoder.CodecInfo.FriendlyName);
        }
    }
}
