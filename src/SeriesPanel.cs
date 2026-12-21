using Microsoft.Win32;
using System.Text;
namespace LightScope;
partial class Shell
{
    Portfolio series=new();
    readonly Dictionary<int,(Point A,Point B,int R,(Point A,Point B,int R)[] Pins)> readings=new();
    int activeItem=-1,analysisMode=-1;
    BitmapSource? analysisImage;
    internal void OpenMany(string[] paths){
        if(paths.Length==1)LoadPath(paths[0],false);
        else LoadSeries(paths);
    }
    async void LoadSeries(string[] paths){
        if(busy)return;
        busy=true;Status.Text=$"正在离线分析 {paths.Length} 张照片…";
        try{
            var result=await Task.Run(()=>Portfolio.Load(paths));
            if(result.Items.Count==0){
                MessageBox.Show(this,string.Join("\n",result.Skipped.Take(5)),"没有可读照片");return;
            }
            readings.Clear();series=result;
            await SelectPhoto(0);
        }catch(Exception ex){MessageBox.Show(this,ex.Message,"读取组照失败");}
        finally{busy=false;}
    }
    async Task SelectPhoto(int index){
        var item=series.Items[index];
        var p=await Task.Run(()=>Photo.Read(item.Path));
        if(Reading.KeyOf(p)!=item.Data.Key)throw new IOException("文件已变化，请重新导入组照。");
        SetPhoto(p,item.Path);
        activeItem=index;
        study=Study.Create(photo,item.Data.Box);
        if(readings.TryGetValue(index,out var saved)){
            a=saved.A;b=saved.B;radius=saved.R;pinned.AddRange(saved.Pins);Resample();
        }
        ChangeTab(5);DrawMarks();
        Status.Text=$"组照 {index+1} / {series.Items.Count}   ·   Shift 拖框后回到「组照分析」，按“更新本张”记录选区和采样线。";
    }
    async void SwitchPhoto(int index){
        if(busy)return;
        busy=true;
        try{await SelectPhoto(index);}
        catch(Exception ex){MessageBox.Show(this,ex.Message,"切换失败");}
        finally{busy=false;}
    }
    void SeriesPanel(){
        Heading("同一作者   /   组照比较");
        var row=new WrapPanel();
        row.Children.Add(ActionButton("多选照片",()=>Pick(false),true));
        row.Children.Add(ActionButton("保存报告",SaveSeries));
        if(activeItem>=0)row.Children.Add(ActionButton("更新本张",()=>{
            readings[activeItem]=(a,b,radius,pinned.ToArray());
            string samples=string.Join("\n",pinned.Append((A:a,B:b,R:radius)).Distinct().Select(q=>Study.Inspect(photo,q.A,q.B,q.R)));
            series.Items[activeItem]=(sourcePath!,Reading.Measure(study,samples));
            ShowPanel();Status.Text="已更新这一张的统计范围和采样记录。";
        }));
        Add(row);
        Note("多选或拖入一组作品。自动跳过重复文件并尝试排除四边白框。Shift 拖框修正范围，再回本页更新。请自行确认同一作者。");
        if(series.Items.Count==0)return;
        Note(series.Summary());Rule();
        for(int j=0;j<series.Items.Count;j++){
            int index=j;
            var data=series.Items[j].Data;
            var name=new TextBlock{Text=$"{j+1}    {data.Name}",TextTrimming=TextTrimming.CharacterEllipsis,MaxWidth=255};
            var select=ActionButton("",()=>SwitchPhoto(index),j==activeItem);select.Content=name;Add(select);
            var bars=new System.Windows.Controls.Primitives.UniformGrid{Columns=3,Margin=new(0,6,4,2)};
            foreach(var c in new[]{data.Shadow,data.Mid,data.Light})bars.Children.Add(new Border{
                Height=18,Background=new SolidColorBrush(c),ToolTip=Band.Hex(c)+"  "+Lab.From(c)});
            Add(bars);Note(data.Details()[(data.Name.Length+3)..]);Rule();
        }
        if(series.Skipped.Count>0)Note("已跳过\n"+string.Join("\n",series.Skipped));
    }
    void SaveSeries(){
        if(series.Items.Count==0){Status.Text="请先多选一组照片。";return;}
        var dialog=new SaveFileDialog{FileName="LightScope-组照分析",Filter="组照报告|*.txt",AddToRecent=false};
        if(dialog.ShowDialog(this)!=true)return;
        try{
            if(!dialog.FileName.EndsWith(".txt",StringComparison.OrdinalIgnoreCase))throw new IOException("请用 TXT 扩展名。");
            File.WriteAllText(dialog.FileName,series.Text(),new UTF8Encoding(true));
            Status.Text="组照分析已保存";
        }catch(Exception e){MessageBox.Show(this,e.Message);}
    }
}
