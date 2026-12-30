import numpy as np, sys
from PIL import Image, ImageDraw
from scipy.interpolate import CubicSpline
# skeleton of "hark" as one stroke; x-height 1, baseline 0, y up
P=np.array(eval(open(sys.argv[1]).read()),float)
def curve(P,n=6000):
    # centripetal chord-length parametrised C2 spline
    d=np.r_[0,np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1)**0.6)]
    cs=CubicSpline(d,P,bc_type='natural'); u=np.linspace(0,d[-1],n); q=cs(u)
    s=np.r_[0,np.cumsum(np.linalg.norm(np.diff(q,axis=0),axis=1))]
    ss=np.linspace(0,s[-1],n); return np.c_[np.interp(ss,s,q[:,0]),np.interp(ss,s,q[:,1])],s[-1]
C,L=curve(P)
nib=float(sys.argv[3]) if len(sys.argv)>3 else .28; ang=np.radians(float(sys.argv[4]) if len(sys.argv)>4 else 42)
r=np.array([np.cos(ang),np.sin(ang)])*nib/2
lo,hi=C.min(0)-.5,C.max(0)+.5; k=1800/(hi-lo)[0]; W,H=1800,int((hi-lo)[1]*k)
im=Image.new('RGB',(W,H),(255,74,28)); d=ImageDraw.Draw(im)
f=lambda p:(float((p[0]-lo[0])*k),float(H-(p[1]-lo[1])*k))
T=np.gradient(C,axis=0); side=T[:,0]*r[1]-T[:,1]*r[0]
for i in range(0,len(C)-6,6):
    a,b=C[i],C[i+6]; c=(255,250,244) if side[i]>0 else (255,205,186)
    d.polygon([f(a-r),f(a+r),f(b+r),f(b-r)],fill=c,outline=c)
for p in P: x,y=f(p); d.ellipse([x-4,y-4,x+4,y+4],fill=(30,30,30))
# minimum curvature radius
t=T/np.linalg.norm(T,axis=1)[:,None]; th=np.unwrap(np.arctan2(t[:,1],t[:,0])); ds=L/len(C); kap=np.abs(np.gradient(th))/ds
print('length',L.round(2),'min radius',(1/kap.max()).round(3),'turning',np.degrees(th[-1]-th[0]).round())
im.save(sys.argv[2])
