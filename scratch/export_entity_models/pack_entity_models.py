"""trees.json -> compact models: {layer: {t:[texW,texH], r: part}}, part = {p:[x,y,z,xRot,yRot,zRot,scale], b:[[x,y,z,dx,dy,dz, u,v, w,h,d, mirror, faces]], c:{name:part}}"""
import io
import json
import sys
import zipfile
from PIL import Image
z=zipfile.ZipFile(sys.argv[2]); E='assets/minecraft/textures/entity/'
T=json.load(open(sys.argv[1]))
eq=lambda n:Image.open(io.BytesIO(z.read(E+n))).convert('RGBA')
TEX={l:'equipment/'+l.lower()+'/saddle.png' for l in T if l.endswith('_SADDLE')}
FACES=['down','up','west','north','east','south']; stats={}
def face(q):
    xs,ys,zs=[q[k*5] for k in range(4)],[q[k*5+1] for k in range(4)],[q[k*5+2] for k in range(4)]
    return xs,ys,zs,[q[k*5+3] for k in range(4)],[q[k*5+4] for k in range(4)]
def cube(polys,W,H,img,layer):
    A=[face(q) for q in polys]; xs=sum((a[0] for a in A),[]);ys=sum((a[1] for a in A),[]);zs=sum((a[2] for a in A),[])
    lo=[min(xs),min(ys),min(zs)];hi=[max(xs),max(ys),max(zs)]
    if img and all(max(img.crop((int(round(min(a[3])*W)),int(round(min(a[4])*H)),max(int(round(max(a[3])*W)),int(round(min(a[3])*W))+1),max(int(round(max(a[4])*H)),int(round(min(a[4])*H))+1))).getchannel('A').getdata())==0 for a in A if max(a[3])-min(a[3])>1e-6 and max(a[4])-min(a[4])>1e-6): stats[layer]=stats.get(layer,0)+1; return None
    return [round(v,4)+0 for v in lo+hi],[[round(v*(W if i%2==0 else H),3)+0 for i,v in enumerate(sum(([q[k*5+3],q[k*5+4]] for k in range(4)),[]))] for q in polys],polys
def solve(polys,W,H,img,layer):
    r=cube(polys,W,H,img,layer)
    if r is None: return None
    (x0,y0,z0,x1,y1,z1),uv,_=r
    # texture layout: brute force the parameters from the uv of the faces, checked exactly below
    import itertools
    C=lambda m:[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]] if not m else [[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[x1,y0,z1],[x0,y0,z1],[x0,y1,z1],[x1,y1,z1]]
    dims=[sorted({round(x1-x0-2*g,3) for g in G}) for G in [()]]
    out=None
    ext=lambda q,o:round(max(q[o::2])-min(q[o::2]),3)
    if len(polys)==6: sizes=[(ext(uv[3],0),ext(uv[3],1),ext(uv[2],0))] # north is w*h, west is d*h
    else: sizes=[tuple(round(v-2*g,3) for v in (x1-x0,y1-y0,z1-z0)) for g in (0,.05,.1,.2,.25,.3,.5)]
    for w,h,d in sizes:
        if min(w,h,d)<-1e-6: continue
        for m in (0,1):
            def F(u,v): return [([5,4,0,1],u+d,v,u+d+w,v+d),([2,3,7,6],u+d+w,v+d,u+d+2*w,v),([0,4,7,3],u,v+d,u+d,v+d+h),([1,0,3,2],u+d,v+d,u+d+w,v+d+h),([5,1,2,6],u+d+w,v+d,u+2*d+w,v+d+h),([4,5,6,7],u+2*d+w,v+d,u+2*d+2*w,v+d+h)]
            us=[a for q in uv for a in q[0::2]]; vs=[a for q in uv for a in q[1::2]]
            for u,v in {(round(min(us)-k,3),round(min(vs)-j,3)) for k in (0,d,d+w,2*d+w) for j in (0,d)}:
                f=F(u,v); c=C(m); mask=0; good=True
                for q,quv in zip(polys,uv):
                    want={(round(q[k*5],1),round(q[k*5+1],1),round(q[k*5+2],1),round(quv[k*2],1),round(quv[k*2+1],1)) for k in range(4)}; hit=False
                    for i,(cs,u0,v0,u1,v1) in enumerate(f):
                        if mask>>i&1: continue
                        have={(round(c[cs[k]][0],1),round(c[cs[k]][1],1),round(c[cs[k]][2],1),round((u1,u0,u0,u1)[k],1),round((v0,v0,v1,v1)[k],1)) for k in range(4)}
                        if have==want: mask|=1<<i; hit=True; break
                    if not hit: good=False; break
                if good: return [x0,y0,z0,round(x1-x0,4),round(y1-y0,4),round(z1-z0,4),u,v,w,h,d]+([m,mask] if mask!=63 else [m] if m else [])
    raise Exception(f'{layer}: no layout for {(x0,y0,z0,x1,y1,z1)} {uv[0]}')
def part(t,W,H,img,layer):
    b=[c for c in (solve(p,W,H,img,layer) for p in t['cubes'] if p) if c]; ch={n:q for n,q in ((n,part(c,W,H,img,layer)) for n,c in t['children'].items()) if q}
    if not b and not ch: return None
    p=t['pose']; r={}
    while len(p)>0 and p[-1]==(1 if len(p)==7 else 0): p=p[:-1]
    if p: r['p']=p
    if b: r['b']=b
    if ch: r['c']=ch
    return r
O={}
for l,t in T.items():
    (W,H),t=t['size'],t['root']; img=None
    if l in TEX: img=eq(TEX[l]); assert img.size==(W,H),(l,img.size)
    O[l]={'t':[W,H],'r':part(t,W,H,img,l)}
same={}
for l in list(O):
    k=json.dumps(O[l]); 
    if k in same: O[l]=same[k]
    else: same[k]=l
num=lambda o:json.dumps(o,separators=(',',':')).replace('.0,',',').replace('.0]',']')
open(sys.argv[3],'w').write('{\n'+',\n'.join(f'            {l}: {num(v)}' for l,v in O.items())+'\n        }')
print('layers',len(O),'aliases',[f'{l}={v}' for l,v in O.items() if isinstance(v,str)],'invisible boxes dropped',stats,'size',len(open(sys.argv[3]).read()))
