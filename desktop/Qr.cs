using System.Text;
namespace LightScope;

// QR v3-L byte mode, 55 data bytes, one RS block, mask 0.
static class Qr{
    static int Multiply(int a,int b){
        int c=0;
        while(b>0){
            if((b&1)!=0)c^=a;
            b>>=1;a<<=1;if(a>=256)a^=0x11d;
        }return c;
    }
    internal static bool[,] Encode(string url){
        var input=Encoding.ASCII.GetBytes(url);
        if(input.Length>53)throw new ArgumentException("地址过长");
        var data=new int[70];int pos=0;
        void Bits(int v,int n){
            while(n-->0){data[pos/8]|=((v>>n)&1)<<(7-pos%8);pos++;}
        }
        Bits(4,4);Bits(input.Length,8);
        foreach(var b in input)Bits(b,8);
        Bits(0,4);
        for(int k=0;pos<440;k++)Bits(k%2==0?236:17,8);
        int[] gen=[1];
        for(int i=0,root=1;i<15;i++,root=Multiply(root,2)){
            var g=new int[i+2];
            for(int j=0;j<=i;j++){g[j]^=gen[j];g[j+1]^=Multiply(gen[j],root);}
            gen=g;
        }
        int[] work=(int[])data.Clone();
        for(int i=0;i<55;i++){
            int factor=work[i];
            for(int j=0;j<=15;j++)work[i+j]^=Multiply(gen[j],factor);
        }
        Array.Copy(work,55,data,55,15);
        const int n=29;
        var grid=new bool[n,n];var reserved=new bool[n,n];
        void Mark(int x,int y,bool black){
            if(x<0||y<0||x>=n||y>=n)return;
            reserved[x,y]=true;grid[x,y]=black;
        }
        for(int i=0;i<n;i++){Mark(i,6,i%2==0);Mark(6,i,i%2==0);}
        foreach(var (u,v) in new[]{(3,3),(25,3),(3,25),(22,22)}){
            int r=u==22?2:4;
            for(int x=-r;x<=r;x++)for(int y=-r;y<=r;y++){
                int k=Math.Max(Math.Abs(x),Math.Abs(y));
                Mark(u+x,v+y,r==2?k!=1:k!=2&&k!=4);
            }
        }
        bool Bit(int i)=>(0x77c4>>i&1)==1;
        for(int i=0;i<6;i++)Mark(8,i,Bit(i));
        Mark(8,7,Bit(6));Mark(8,8,Bit(7));Mark(7,8,Bit(8));
        for(int i=9;i<15;i++)Mark(14-i,8,Bit(i));
        for(int i=0;i<8;i++)Mark(n-1-i,8,Bit(i));
        for(int i=8;i<15;i++)Mark(8,n-15+i,Bit(i));
        Mark(8,n-8,true);
        pos=0;bool up=true;
        for(int right=n-1;right>0;right-=2){
            if(right==6)right--;
            for(int j=0;j<n;j++)for(int a=0;a<2;a++){
                int x=right-a,y=up?n-1-j:j;
                if(reserved[x,y])continue;
                bool bit=pos<560&&((data[pos/8]>>(7-pos%8))&1)!=0;
                grid[x,y]=bit^((x+y)%2==0);pos++;
            }
            up=!up;
        }
        if(pos!=567)throw new InvalidOperationException();
        return grid;
    }
}
