// SPDX-License-Identifier: GPL-3.0-only
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Win32;

namespace LightScope;

sealed class ModelSetup : Window {
    readonly TextBlock list=new(){Margin=new Thickness(0,16,0,16),LineHeight=24};
    readonly TextBlock status=new(){TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,14,0,0)};
    readonly Button download=new(),import=new(),skip=new();
    CancellationTokenSource? pending;
    readonly ModelStore store;

    public ModelSetup(ModelStore models) {
        store=models;
        Title="光谱暗房 · 修复基础模型";
        Width=520;SizeToContent=SizeToContent.Height;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        ResizeMode=ResizeMode.CanMinimize;
        Background=new SolidColorBrush(Color.FromRgb(13,21,37));
        Foreground=Brushes.WhiteSmoke;FontSize=14;
        var panel=new StackPanel{Margin=new Thickness(24)};
        Content=panel;
        panel.Children.Add(new TextBlock{Text="基础模型缺失或损坏",FontSize=22,FontWeight=FontWeights.SemiBold});
        panel.Children.Add(list);
        panel.Children.Add(new TextBlock{Text="请重新解压完整发布包，或从其他副本的 ai 文件夹导入。也可从 Google 和 Hugging Face 下载缺失文件。暂时跳过仍可调色。",TextWrapping=TextWrapping.Wrap});
        panel.Children.Add(status);
        var row=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,18,0,0)};
        panel.Children.Add(row);
        foreach(var button in new[]{download,import,skip}){
            button.Padding=new Thickness(12,7,12,7);
            button.Margin=new Thickness(0,0,10,0);
            row.Children.Add(button);
        }
        RefreshList();
        import.Content="从文件夹导入";
        skip.Content="先调色";
        download.Click+=async (_,_)=>await Fill(null);
        import.Click+=async (_,_)=>{
            var dialog=new OpenFolderDialog{Title="选择包含模型的 ai 文件夹"};
            if(dialog.ShowDialog(this)==true)await Fill(dialog.FolderName);
        };
        skip.Click+=(_,_)=>{
            if(pending!=null)pending.Cancel();
            else DialogResult=true;
        };
        Closing+=(_,e)=>{if(pending!=null){e.Cancel=true;pending.Cancel();}};
    }

    void RefreshList() {
        var missing=store.Missing;
        list.Text=string.Join("\n",ModelStore.Models.Select(m=>
            $"{(missing.Contains(m)?"待补齐":"已就绪")}   {m.Label}   {m.Bytes/1e6:F1} MB"));
        download.Content=$"下载 {missing.Sum(m=>m.Bytes)/1e6:F1} MB";
    }

    async Task Fill(string? source) {
        download.IsEnabled=import.IsEnabled=false;
        skip.Content="取消";
        using var cts=new CancellationTokenSource();
        pending=cts;
        var progress=new Progress<string>(s=>{if(pending==cts)status.Text=s;});
        try {
            await Task.Run(()=>store.FillAsync(source,progress,cts.Token));
        } catch(OperationCanceledException) {
            status.Text="已取消。可重试或先调色。";
            store.Rescan();
        } catch(Exception ex) {
            status.Text=ex.Message+"\n请重试或选择离线文件夹。";
        } finally {
            pending=null;
            download.IsEnabled=import.IsEnabled=true;
            skip.Content="先调色";
            RefreshList();
        }
        if(store.Missing.Length==0)DialogResult=true;
    }
}
