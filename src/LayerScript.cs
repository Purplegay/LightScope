namespace LightScope;
static class LayerScript
{
    public static string Build(Transfer t){
        string Values(int[] v)=>"["+string.Join(",",v)+"]";
        // 仅插入数值与固定资源名。源文件名和用户输入不进入可执行部分。
        return $$"""
#target photoshop
(function () {
    var axis={{Values(StyleProfile.Axis)}}, tone={{Values(t.Master)}};
    var rgb=[{{string.Join(",",t.RGB.Select(Values))}}], saturation={{t.Saturation}};
    var c=charIDToTypeID, s=stringIDToTypeID;
    if (!app.documents.length || app.activeDocument.mode!=DocumentMode.RGB) {
        alert("请先打开对应的 RGB 底片。"); return;
    }
    var original=app.activeDocument;
    var copy=original.duplicate("LightScope - 迁移副本");
    app.activeDocument=copy;
    var group=copy.layerSets.add();
    group.name="LightScope 调色";
    group.blendMode=BlendMode.PASSTHROUGH;
    function makeLayer(type, settings, name) {
        var make=new ActionDescriptor(), ref=new ActionReference(), inside=new ActionDescriptor();
        ref.putClass(c("AdjL"));
        make.putReference(c("null"),ref);
        inside.putString(c("Nm  "),name);
        inside.putObject(c("Type"),type,settings);
        make.putObject(c("Usng"),c("AdjL"),inside);
        executeAction(c("Mk  "),make,DialogModes.NO);
        var layer=copy.activeLayer;
        if (layer.parent.typename!="LayerSet" || layer.parent.name!=group.name)
            layer.move(group,ElementPlacement.INSIDE);
        copy.activeLayer=layer;
    }
    function curve(keys, tables, name) {
        var d=new ActionDescriptor(), channels=new ActionList();
        d.putEnumerated(s("presetKind"),s("presetKindType"),s("presetKindCustom"));
        for(var j=0;j<keys.length;j++) {
            var adj=new ActionDescriptor(), channel=new ActionReference(), list=new ActionList();
            channel.putEnumerated(c("Chnl"),c("Chnl"),c(keys[j]));
            adj.putReference(c("Chnl"),channel);
            for(var i=0;i<axis.length;i++) {
                var point=new ActionDescriptor();
                point.putDouble(c("Hrzn"),axis[i]);
                point.putDouble(c("Vrtc"),tables[j][i]);
                list.putObject(c("Pnt "),point);
            }
            adj.putList(c("Crv "),list);
            channels.putObject(c("CrvA"),adj);
        }
        d.putList(c("Adjs"),channels);
        makeLayer(c("Crvs"),d,name);
    }
    try {
        curve(["Cmps"],[tone],"01 影调");
        curve(["Rd  ","Grn ","Bl  "],rgb,"02 分区偏色");
        if(saturation!=0) {
            var d=new ActionDescriptor(), controls=new ActionList(), master=new ActionDescriptor();
            d.putBoolean(c("Clrz"),false);
            master.putInteger(c("H   "),0);
            master.putInteger(c("Strt"),saturation);
            master.putInteger(c("Lght"),0);
            controls.putObject(c("Hst2"),master);
            d.putList(c("Adjs"),controls);
            makeLayer(c("HStr"),d,"03 饱和度");
        }
        copy.activeLayer=group;
    } catch (err) {
        alert("图层创建未完成，请使用 ACV 或 CUBE 文件。"+err); return;
    }
    if (!{{(t.Knobs.Local||t.Knobs.Protect>0?"true":"false")}}) return;
    var maskFile=new File(File($.fileName).parent.fsName+"/mask-apply.png"), temp=null;
    try {
        if (!maskFile.exists) throw Error("找不到 mask-apply.png");
        for(var k=0;k<app.documents.length;k++) {
            var opened="";
            try {opened=app.documents[k].fullName.fsName;}catch(ignored){}
            if(opened==maskFile.fsName) throw Error("蒙版已打开");
        }
        temp=app.open(maskFile);
        if(temp==original||temp==copy){temp=null;throw Error("蒙版打开失败");}
        if(Math.abs(temp.width.as("px")/temp.height.as("px")/ (copy.width.as("px")/copy.height.as("px"))-1)>.005)
            throw Error("图像比例不符");
        temp.resizeImage(copy.width,copy.height,copy.resolution,ResampleMethod.BICUBIC);
        if (temp.bitsPerChannel!=copy.bitsPerChannel)temp.bitsPerChannel=copy.bitsPerChannel;
        var count=copy.channels.length;
        temp.channels[0].duplicate(copy);
        temp.close(SaveOptions.DONOTSAVECHANGES);temp=null;
        app.activeDocument=copy;
        if(copy.channels.length!=count+1)throw Error("蒙版通道未建立");
        var alpha=copy.channels[count];
        copy.activeChannels=copy.componentChannels;
        copy.activeLayer=group;
        copy.selection.load(alpha,SelectionType.REPLACE);
        var create=new ActionDescriptor(), at=new ActionReference();
        create.putClass(c("Nw  "),c("Chnl"));
        at.putEnumerated(c("Chnl"),c("Chnl"),c("Msk "));
        create.putReference(c("At  "),at);
        create.putEnumerated(c("Usng"),c("UsrM"),c("RvlS"));
        executeAction(c("Mk  "),create,DialogModes.NO);
        copy.selection.deselect();
        alpha.remove();
    } catch(err) {
        if(temp)temp.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument=copy;
        alert("请检查组蒙版，必要时手动载入 mask-apply.png。"+err);
    }
})();
""";
    }
}
