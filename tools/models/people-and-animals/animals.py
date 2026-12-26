# Builds public/models/animals.glb: the street cow and the street dog, standing (with bones, so they can walk) and lying down.
# Each animal is modelled as one soft skin over muscles and bones given in real metres: x = its right, y = the way it faces, z = up.
import sys, json, struct, os, numpy as np
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes
from people import decimate, normals, norm, smooth, biggest, Vector, BVHTree
PARTS=['coat','patches','underside','horns','dark']; P={n:i for i,n in enumerate(PARTS)}
LEGS=['frontLeft','frontRight','backLeft','backRight']
BONES=['body','neck','head','tail','tailTip']+[l+s for l in LEGS for s in('Upper','Middle','Lower')]; B={b:i for i,b in enumerate(BONES)}
PARENT={'neck':'body','head':'neck','tail':'body','tailTip':'tail',**{l+'Upper':'body' for l in LEGS},**{l+'Middle':l+'Upper' for l in LEGS},**{l+'Lower':l+'Middle' for l in LEGS}}
class Lump:  # flesh between two points, thicker at one end than the other; `flat` squeezes it along x, y, z
    def __init__(s,bone,a,b,ra,rb=None,flat=(1,1,1),k=None): s.bone,s.a,s.b,s.ra,s.rb,s.flat,s.k=bone,np.array(a,float),np.array(b,float),ra,ra if rb is None else rb,np.array(flat,float),k
    def distance(s,p):
        q=(p-s.a)/s.flat; d=(s.b-s.a)/s.flat; L=(d*d).sum(); t=np.clip((q@d.astype(p.dtype))/L,0,1) if L>0 else 0*q[...,0]
        return (np.sqrt(((q-t[...,None]*d.astype(p.dtype))**2).sum(-1))-(s.ra+(s.rb-s.ra)*t))*s.flat.min()**.5
def both(name,l):  # the same lump on the left and on the right
    f=lambda b,sg:b.replace('*','Left' if sg<0 else 'Right'); return [Lump(f(l.bone,sg),l.a*[sg,1,1],l.b*[sg,1,1],l.ra,l.rb,l.flat,l.k) for sg in(-1,1)]
def skin(lumps,h,k,count):
    lo=np.min([np.minimum(l.a-l.ra,l.b-l.rb) for l in lumps],0)-4*h; hi=np.max([np.maximum(l.a+l.ra,l.b+l.rb) for l in lumps],0)+4*h; n=np.ceil((hi-lo)/h).astype(int)
    g=(lo+h*np.stack(np.meshgrid(*[np.arange(i) for i in n],indexing='ij'),-1)).astype(np.float32); f=None
    for l in lumps:
        # each lump only matters near itself
        a=np.maximum(((np.minimum(l.a,l.b)-max(l.ra,l.rb)-.09-lo)/h).astype(int),0); b=np.minimum(((np.maximum(l.a,l.b)+max(l.ra,l.rb)+.09-lo)/h).astype(int)+1,n); s=tuple(slice(i,j) for i,j in zip(a,b))
        if f is None: f=np.full(n,.1,np.float32)
        d=l.distance(g[s]); kk=l.k or k; c=np.maximum(kk-np.abs(f[s]-d),0)/kk; f[s]=np.minimum(f[s],d)-c*c*kk/4
    v,t,_,_=marching_cubes(nd.gaussian_filter(f,.7),0,spacing=(h,)*3); v=v+lo; v,t=biggest(v,t,.2); full=normals(v,t)
    v2,t2=decimate(v,t,count); n2=norm(full[cKDTree(v).query(v2,k=3)[1]].sum(1)); return v2,facing(v2,t2,n2),n2
def facing(v,f,n):
    c=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]]); out=f.copy(); m=(c*n[f].sum(1)).sum(1)<0; out[m]=out[m][:,::-1]; return out
def weights(v,lumps,soft):
    w=np.zeros((len(v),len(BONES)))
    for l in lumps: np.maximum(w[:,B[l.bone]],np.exp(-np.maximum(l.distance(v),-.02)/soft),out=w[:,B[l.bone]])
    w[w<w.max(1,keepdims=True)*.04]=0; return w/w.sum(1,keepdims=True)
def tube(path,radii,round_=6,flat=1.,side=(0,1,0),steps=None):  # horns, ears, tails: a bent tube, squeezed along `side`
    path=np.array(path,float); steps=steps or len(path)*2; u=np.linspace(0,len(path)-1,steps); p=np.stack([np.interp(u,range(len(path)),path[:,i]) for i in range(3)],1); p=nd.gaussian_filter1d(p,.8,axis=0,mode='nearest'); r=np.interp(u,range(len(path)),radii)
    v=[];f=[]
    for i in range(steps):
        t=norm(p[min(i+1,steps-1)]-p[max(i-1,0)]); s=np.array(side,float); s=norm(s-t*(s@t)); o=np.cross(t,s)
        for j in range(round_): a=2*np.pi*j/round_; v.append(p[i]+r[i]*(np.cos(a)*o+flat*np.sin(a)*s))
        if i:
            for j in range(round_): q,q2=(i-1)*round_+j,(i-1)*round_+(j+1)%round_; f+=[(q,q+round_,q2+round_),(q,q2+round_,q2)]
    for e,k in((0,0),(steps-1,(steps-1)*round_)):
        v.append(p[e]); f+=[(len(v)-1,k+j,k+(j+1)%round_) for j in range(round_)]
    v=np.array(v);f=np.array(f); centre=np.concatenate([np.repeat(p,round_,0),p[[0]]-norm(p[1]-p[0])*-.01,p[[-1]]+norm(p[-2]-p[-1])*.01]); n=norm(v-centre); f=facing(v,f,n); return v,f,n
def eye_on(v,f,outside,middle,sunk):  # where a line from outside meets the skin, and a little further in
    a,b=np.array(outside,float),np.array(middle,float); hit=BVHTree.FromPolygons(v.tolist(),f.tolist()).ray_cast(Vector(a),Vector(norm(b-a)))[0]; return np.array(hit)+norm(b-a)*sunk
def ball(c,r,k=8):
    a=[(np.pi*i/5,2*np.pi*j/k) for i in range(6) for j in range(k)]; n=np.array([[np.sin(t)*np.cos(q),np.sin(t)*np.sin(q),np.cos(t)] for t,q in a]); v=np.array(c)+n*r; f=[]
    for i in range(5):
        for j in range(k): q,q2=i*k+j,i*k+(j+1)%k; f+=[(q,q+k,q2+k),(q,q2+k,q2)]
    return v,facing(v,np.array(f),n),n
class Sheet: pass
def sheet(mesh,part,w=None,bone=None,shade=1.):
    s=Sheet(); s.v,s.f,s.n=mesh; k=len(s.v); s.part=np.full(k,P[part]) if isinstance(part,str) else part; s.shade=np.full(k,shade,float) if np.isscalar(shade) else shade
    if w is None: w=np.zeros((k,len(BONES))); w[:,B[bone]]=1
    s.w=w; return s
def blotches(v,seed,size):  # smooth random patches, different on the two sides
    r=np.random.default_rng(seed); q=v/size; return sum(np.sin(q@r.normal(size=3)*1.6+r.uniform(0,6.3)) for _ in range(7))/2.6
def shaded(sheets):
    v=np.concatenate([s.v for s in sheets]);f=[];o=0
    for s in sheets: f.append(s.f+o);o+=len(s.v)
    size=np.ptp(v[:,1]); v=np.concatenate([v,[[-9,-9,0],[9,-9,0],[9,9,0],[-9,9,0]]]); f.append(np.array([[o,o+1,o+2],[o,o+2,o+3]])); bv=BVHTree.FromPolygons(v.tolist(),np.concatenate(f).tolist()); d=norm(np.random.default_rng(3).normal(size=(64,3)))
    for s in sheets:
        a=np.empty(len(s.v))
        for i in range(len(s.v)):
            up=d[d@s.n[i]>.08]; c=up@s.n[i]; start=Vector(s.v[i]+s.n[i]*.006); hit=np.array([bv.ray_cast(start,Vector(x),size*.22)[0] is not None for x in up]); a[i]=1-(c*hit).sum()/c.sum()
        s.shade=s.shade*(.60+.40*np.clip(a*1.1,0,1))
# ---------------------------------------------------------------- the cow
def cow(lying,buffalo=False):
    """A street cow with its hump and dewlap; `buffalo`: the black water buffalo, heavier, head held low, horns swept back."""
    X=.0; L=lambda *a,**k:Lump(*a,**k); drop=.47 if lying else 0.; z=lambda q:[q[0],q[1],q[2]-drop]
    b=[L('body',z([0,.42,.94]),z([0,.10,.93]),.265,.30,(.93,1,1)),L('body',z([0,.10,.93]),z([0,-.38,.97]),.30,.255,(.95,1,1)),L('body',z([0,.05,.86]),z([0,-.25,.86]),.25,.23,(1,1,1)),
       L('body',z([0,-.38,1.01]),z([0,-.68,1.06]),.235,.16,(.92,1,1)),L('body',z([0,.56,1.20]),z([0,-.78,1.21]),.040,.035,k=.09),
       L('body',z([0,.66,.90]),z([0,.52,.80]),.17,.17,(.72,1,1)),                                   # brisket
       L('body',z([0,.44,1.27]),z([0,.40,1.34]),.125,.075,(.62,1,1),k=.06)]                          # hump
    b+=both('',L('body',z([.17,-.40,1.19]),z([.12,-.52,1.20]),.045,.04,k=.07))+both('',L('body',z([.085,-.80,1.10]),z([.07,-.74,1.14]),.045,.05,k=.07))
    N=(lambda q:z([q[0],q[1]+.03*smooth(.6,1.05,q[1]),q[2]-.20*smooth(.6,1.05,q[1])])) if buffalo else (lambda q:z(q))
    b+=[L('neck',N([0,.60,1.06]),N([0,.98,1.24]),.20,.120,(.60,1,1)),L('neck',N([0,.60,1.16]),N([0,1.00,1.31]),.10,.075,(.6,1,1))]
    for i,(a,c,r) in enumerate([((0,.70,.84),(0,.74,.74),.10),((0,.84,.96),(0,.86,.86),.09),((0,.98,1.06),(0,1.00,.98),.075),((0,1.10,1.12),(0,1.10,1.07),.05)] if not buffalo else []): b.append(L('neck' if i else 'body',N(a),N(c),r,r*.8,(.17,1,1),k=.06))  # dewlap
    b+=[L('head',N([0,1.07,1.345]),N([0,1.20,1.24]),.098,.088,(.92,1,1),k=.05),L('head',N([0,1.20,1.24]),N([0,1.41,1.065]),.080,.060,(.86,1,1),k=.04),L('head',N([0,1.40,1.065]),N([0,1.435,1.045]),.064,.060,(1.08,1,1),k=.03),L('head',N([0,1.36,1.02]),N([0,1.17,1.15]),.036,.065,(1.0,1,1),k=.04)]
    b+=both('',L('head',N([.055,1.13,1.20]),N([.045,1.20,1.17]),.055,.045,k=.05))+both('',L('head',N([.070,1.165,1.318]),N([.062,1.215,1.285]),.022,.018,k=.03))
    if buffalo:
        b=[l for l in b if not(l.k==.06 and l.bone=='body' and l.a[1]>.4 and l.a[2]>1.2-drop)]  # no hump
        b+=[L('body',z([0,.40,.90]),z([0,-.45,.92]),.315,.285,(1.06,1,1)),L('neck',N([0,.60,1.02]),N([0,.98,1.20]),.215,.150,(.80,1,1)),L('head',N([0,1.12,1.27]),N([0,1.38,1.07]),.092,.074,(1.02,1,1),k=.05)]
    hoof=[]
    if not lying:
        b+=both('',L('front*Upper',[.155,.50,1.02],[.175,.44,.76],.13,.088,(.62,1,1),k=.07))+both('',L('front*Middle',[.170,.44,.76],[.150,.50,.43],.082,.050,(.85,1,1),k=.04))+both('',L('front*Lower',[.150,.505,.43],[.150,.505,.40],.054,.050,k=.02))+both('',L('front*Lower',[.150,.50,.40],[.150,.485,.15],.041,.034,k=.03))+both('',L('front*Lower',[.150,.485,.145],[.150,.51,.075],.044,.042,k=.02))
        b+=both('',L('back*Upper',[.135,-.56,1.03],[.180,-.44,.76],.185,.115,(.62,1,1),k=.08))+both('',L('back*Middle',[.178,-.45,.76],[.150,-.70,.51],.105,.050,(.72,1,1),k=.05))+both('',L('back*Upper',[.11,-.70,1.00],[.15,-.62,.72],.10,.07,(.6,1,1),k=.06))+both('',L('back*Lower',[.150,-.735,.535],[.150,-.70,.46],.036,.046,k=.03))+both('',L('back*Lower',[.150,-.70,.46],[.150,-.675,.155],.043,.036,k=.03))+both('',L('back*Lower',[.150,-.675,.15],[.150,-.645,.075],.046,.044,k=.02))
        for sg in(-1,1):
            for leg,y in(('front',.525),('back',-.625)):
                bone=leg+('Left' if sg<0 else 'Right')+'Lower'
                for t in(-1,1): hoof.append((bone,[[sg*.150+t*.020,y-.022,.078],[sg*.150+t*.023,y-.004,.040],[sg*.150+t*.025,y+.012,.0]],[.026,.031,.034]))
        b+=[L('body',[0,-.44,.70],[0,-.36,.72],.11,.10,(1,1,.9),k=.06)]+both('',L('body',[.045,-.40,.62],[.047,-.40,.575],.016,.012,k=.02))+both('',L('body',[.045,-.48,.62],[.047,-.48,.575],.016,.012,k=.02))
    else:
        b+=both('',L('body',[.17,.50,.50],[.21,.42,.25],.14,.10,(.65,1,1),k=.07))+both('',L('body',[.21,.42,.23],[.19,.72,.085],.085,.056,k=.04))+both('',L('body',[.19,.73,.075],[.20,.47,.05],.052,.040,k=.03))
        b+=[L('body',[.15,-.52,.52],[.29,-.28,.25],.20,.13,(.8,1,1),k=.08),L('body',[.30,-.26,.21],[.36,-.62,.085],.115,.055,(.9,1,1),k=.05),L('body',[.36,-.62,.07],[.37,-.30,.045],.048,.040,k=.03),
            L('body',[-.15,-.52,.50],[-.23,-.24,.23],.20,.13,(.8,1,1),k=.08),L('body',[-.24,-.24,.19],[-.24,-.56,.08],.11,.05,(.9,1,1),k=.05),L('body',[0,.1,.36],[0,-.4,.34],.29,.28,(1.08,1,1),k=.08)]
        for bone,x,y,s in(('body',.20,.435,-1),('body',-.20,.435,-1),('body',.375,-.265,1)):
            for t in(-1,1): hoof.append((bone,[[x+t*.018,y-s*.012,.045],[x+t*.022,y+s*.03,.040],[x+t*.022,y+s*.075,.028]],[.026,.031,.024]))
    v,f,n=skin(b,.011,.10,3000 if not lying else 2500); w=weights(v,b,.028); zz=v[:,2]+drop; part=np.zeros(len(v),int); shade=np.ones(len(v))
    spots=blotches(v,11,.30); part[spots>.42]=P['patches']
    under=(n[:,2]<-.72)&(np.abs(v[:,0])<.20)&(zz<.80)&(zz>.55)&(v[:,1]<.45); part[under]=P['underside']
    low=.20 if buffalo else 0; muzzle=(v[:,1]>1.415+.03*buffalo)&(zz<1.10-low); ring=(v[:,1]>1.345+.03*buffalo)&~muzzle&(zz<1.16-low); part[ring]=P['underside']; part[muzzle]=P['dark']
    shade*=1-.16*smooth(1.22,1.36,zz)*(v[:,1]<.7)*(not buffalo)-.10*smooth(.45,.15,zz)*(1-lying); 
    out=[sheet((v,f,n),part,w=w,shade=shade)]
    for sg in(-1,1):
        q=lambda p:N([sg*p[0],p[1],p[2]])
        horn=((.060,1.055,1.405),(.105,1.050,1.440),(.150,1.055,1.500),(.158,1.075,1.565),(.140,1.100,1.620)) if not buffalo else ((.055,1.080,1.395),(.135,1.030,1.400),(.215,.950,1.400),(.255,.850,1.430),(.235,.770,1.490),(.185,.735,1.540))
        out.append(sheet(tube([q(p) for p in horn],[.026,.024,.019,.013,.004] if not buffalo else [.040,.040,.035,.027,.017,.005],7,.7 if buffalo else 1,side=(0,0,1)),'horns',bone='head',shade=.95 if not buffalo else .6))
        ear=tube([q(p) for p in((.080,1.045,1.355),(.125,1.035,1.352),(.185,1.030,1.330),(.240,1.030,1.295),(.275,1.032,1.265))],[.020,.036,.048,.036,.006],8,.26,side=(0,.9,-.35 ) ,steps=8); inside=ear[2][:,1]>.25; out.append(sheet(ear,np.where(inside,P['underside'],P['coat']),bone='head',shade=np.where(inside,.78,.95)))
        out.append(sheet(ball(q((.081 if not buffalo else .092,1.196,1.290)),.0205),'dark',bone='head',shade=.8)); out.append(sheet(ball(q((.034,1.470,1.072)),.0125,6),'dark',bone='head',shade=.35))
    for bone,path,r in hoof: out.append(sheet(tube(path,r,7,.95,steps=3),'dark',bone=bone))
    if not lying: t=[(0,-.80,1.20),(0,-.875,1.13),(0,-.895,.98),(0,-.885,.76),(0,-.88,.55)]; tuft=[(0,-.88,.57),(0,-.885,.47),(0,-.885,.36),(0,-.88,.24)]
    else: t=[(0,-.80,.73),(0,-.89,.64),(.03,-.93,.40),(.10,-.95,.16),(.22,-.93,.045)]; tuft=[(.21,-.93,.045),(.29,-.90,.04),(.38,-.85,.035),(.45,-.80,.03)]
    m=tube(t,[.034,.028,.021,.016,.013],6,steps=10); k=smooth(z([0,0,.98])[2],z([0,0,.72])[2],m[0][:,2])*(1-lying); w=np.zeros((len(m[0]),len(BONES))); w[:,B['tail']]=1-k; w[:,B['tailTip']]=k; out.append(sheet(m,'coat',w=w,shade=.95)); out.append(sheet(tube(tuft,[.014,.032,.034,.006],7,steps=7),'dark',bone='tail' if lying else 'tailTip'))
    J={'body':[0,0,.95-drop],'neck':z([0,.62,1.08]),'head':N([0,1.03,1.29]),'tail':z([0,-.80,1.19]),'tailTip':z([0,-.895,.88])}
    for l,sg in(('Left',-1),('Right',1)): J.update({f'front{l}Upper':[sg*.155,.48,1.00],f'front{l}Middle':[sg*.170,.44,.76],f'front{l}Lower':[sg*.150,.50,.42],f'back{l}Upper':[sg*.135,-.55,1.02],f'back{l}Middle':[sg*.178,-.44,.76],f'back{l}Lower':[sg*.150,-.71,.50]})
    return out,J
# ---------------------------------------------------------------- the dog
def dog(lying):
    L=lambda *a,**k:Lump(*a,**k); drop=.255 if lying else 0.; z=lambda q:[q[0],q[1],q[2]-drop]; up=.0
    b=[L('body',z([0,.155,.385]),z([0,.02,.400]),.100,.092,(.80,1,1)),L('body',z([0,.02,.400]),z([0,-.16,.435]),.090,.066,(.82,1,1)),L('body',z([0,-.14,.440-.03*lying]),z([0,-.26,.445-.055*lying]),.070,.070,(.92,1,1)),L('body',z([0,.20,.375]),z([0,.215,.41]),.070,.065,(.80,1,1)),
       L('neck',z([0,.175,.445]),z([0,.305,.560]),.084,.062,(.86,1,1)),L('head',z([0,.325,.612]),z([0,.360,.612]),.060,.056,(.98,1,1),k=.03),L('head',z([0,.385,.592]),z([0,.485,.578]),.040,.025,(.92,1,1),k=.035),L('head',z([0,.46,.566]),z([0,.36,.575]),.017,.030,(1,1,1),k=.02)]
    b+=both('',L('head',z([.034,.335,.590]),z([.026,.375,.584]),.030,.024,k=.03))
    feet=[]
    if not lying:
        b+=both('',L('front*Upper',[.060,.175,.420],[.066,.125,.300],.052,.034,(.62,1,1),k=.03))+both('',L('front*Middle',[.066,.128,.300],[.060,.145,.125],.031,.0185,k=.02))+both('',L('front*Lower',[.060,.146,.125],[.060,.158,.035],.0185,.0170,k=.012))+both('',L('front*Lower',[.060,.158,.021],[.060,.190,.016],.0215,.0165,(1.05,1,1),k=.012))
        b+=both('',L('back*Upper',[.050,-.245,.425],[.068,-.185,.305],.074,.046,(.66,1,1),k=.03))+both('',L('back*Middle',[.068,-.188,.300],[.058,-.300,.170],.042,.0190,(.8,1,1),k=.02))+both('',L('back*Lower',[.058,-.306,.172],[.058,-.288,.040],.0185,.0170,k=.012))+both('',L('back*Lower',[.058,-.286,.021],[.058,-.250,.016],.0215,.0165,(1.05,1,1),k=.012))
        claws=[('front*Lower',.060,.203),('back*Lower',.058,-.237)]
    else:
        b+=both('',L('body',[.062,.17,.165],[.072,.11,.060],.052,.036,(.7,1,1),k=.03))+both('',L('body',[.070,.11,.040],[.062,.30,.024],.030,.0195,k=.02))+both('',L('body',[.062,.30,.022],[.060,.345,.017],.0215,.0165,k=.012))
        b+=both('',L('body',[.055,-.24,.165],[.105,-.13,.085],.078,.048,(.8,1,1),k=.03))+both('',L('body',[.105,-.13,.070],[.108,-.275,.030],.044,.021,k=.02))+both('',L('body',[.110,-.275,.024],[.118,-.140,.019],.0195,.0180,k=.012))+[L('body',[0,.10,.10],[0,-.20,.095],.092,.085,k=.03)]
        claws=[('body',.060,.357),('body',.119,-.122)]
    v,f,n=skin(b,.0058,.045,2300 if not lying else 2000); w=weights(v,b,.010); zz=v[:,2]+drop; part=np.zeros(len(v),int); shade=np.ones(len(v))
    # a darker saddle on the back, pale chest, belly, socks and muzzle: the usual markings of an Indian street dog
    part[(n[:,2]>.25)&(zz>.43)&(v[:,1]<.20)&(v[:,1]>-.30)&(blotches(v,5,.09)>-1.0)]=P['patches']
    part[(n[:,2]<-.35)&(zz<.42)&(zz>.30)&(np.abs(v[:,0])<.06)]=P['underside']; part[(v[:,1]>.215)&(n[:,2]<.15)&(zz<.50)&(zz>.30)&(np.abs(v[:,0])<.05)]=P['underside']
    if not lying: part[zz<.075]=P['underside']
    else: part[((v[:,1]>.29)&(v[:,2]<.05))|((np.abs(v[:,0])>.1)&(v[:,1]>-.19)&(v[:,2]<.035))]=P['underside']
    part[(v[:,1]>.425)&(zz<.585)]=P['underside']; part[(v[:,1]>.497)&(zz>.572)]=P['dark']
    out=[sheet((v,f,n),part,w=w,shade=shade)]
    for sg in(-1,1):
        q=lambda p:z([sg*p[0],p[1],p[2]])
        ear=tube([q(p) for p in((.030,.312,.640),(.040,.308,.668),(.048,.306,.696),(.054,.310,.724))],[.028,.027,.017,.003],8,.30,side=(-.25*sg,1,.1),steps=6); inside=ear[2][:,1]>.3; out.append(sheet(ear,np.where(inside,P['underside'],P['coat']),bone='head',shade=np.where(inside,.62,.92)))
        out.append(sheet(ball(eye_on(v,f,q((.20,.3985,.618)),q((0,.3985,.618)),.0052),.0100,8),'dark',bone='head',shade=.8))
    out.append(sheet(ball(z((0,.507,.590)),.0125,7),'dark',bone='head',shade=.7))
    t=[(0,-.305,.475),(0,-.375,.520),(.005,-.415,.590),(.015,-.395,.660),(.030,-.335,.690),(.040,-.285,.670),(.042,-.270,.635)] if not lying else [(0,-.30,.19),(.02,-.37,.12),(.06,-.41,.05),(.12,-.41,.026),(.17,-.36,.022),(.19,-.30,.02)]
    r=[.026,.026,.027,.027,.025,.018,.005][:len(t)]; r[-1]=.005; m=tube(t,r,7,steps=13); o=out[0].v; k=np.repeat(np.linspace(0,1,13),7); k=np.concatenate([k,[0,1]]); k=smooth(.35,.65,k); w=np.zeros((len(m[0]),len(BONES))); w[:,B['tail']]=1-k; w[:,B['tailTip']]=k; tip=np.concatenate([np.repeat(np.linspace(0,1,13),7),[0,1]])>.78; out.append(sheet(m,np.where(tip,P['underside'],P['coat']),w=w,shade=.96))
    J={'body':[0,0,.42-drop],'neck':z([0,.19,.45]),'head':z([0,.315,.585]),'tail':z([0,-.30,.47]),'tailTip':z(t[2]) if not lying else t[2]}
    for l,sg in(('Left',-1),('Right',1)): J.update({f'front{l}Upper':[sg*.060,.165,.41],f'front{l}Middle':[sg*.066,.127,.300],f'front{l}Lower':[sg*.060,.145,.125],f'back{l}Upper':[sg*.050,-.235,.42],f'back{l}Middle':[sg*.068,-.187,.303],f'back{l}Lower':[sg*.058,-.303,.172]})
    return out,J
def write(path,models):
    chunks=[];views=[];acc=[];size=0;nodes=[];meshes=[];skins=[];roots=[]
    def add(arr,ct,ty,tgt,count,**k):
        nonlocal size
        b=arr.tobytes(); b+=b'\0'*(-len(b)%4); views.append({'buffer':0,'byteOffset':size,'byteLength':len(b),**({'target':tgt} if tgt else {}),**({'byteStride':4} if ct!=5126 and tgt==34962 else {})}); chunks.append(b); size+=len(b); acc.append({'bufferView':len(views)-1,'componentType':ct,'count':count,'type':ty,**k}); return len(acc)-1
    G=lambda v:np.stack([v[...,0],v[...,2],-v[...,1]],-1)
    for name,sheets,J in models:
        v,n,w,part,sh=(np.concatenate([getattr(s,k) for s in sheets]) for k in('v','n','w','part','shade')); f=[];o=0
        for s in sheets: f.append(s.f+o);o+=len(s.v)
        f=np.concatenate(f); used=[b for b in BONES if w[:,B[b]].max()>0 or b=='body']; col=[B[b] for b in used]; w=w[:,col]
        if w.shape[1]<4: w=np.pad(w,((0,0),(0,4-w.shape[1])))
        top=np.argsort(-w,1)[:,:4]; tw=np.take_along_axis(w,top,1); tw[tw<.02]=0; tw/=tw.sum(1,keepdims=True); by=np.round(tw*255).astype(int); by[:,0]+=255-by.sum(1); top[by==0]=0
        k=len(v); g=G(v).astype('<f4'); nn=np.zeros((k,4),np.int8); nn[:,:3]=np.round(G(n)*127); pa=np.zeros((k,4),np.uint8); pa[:,0]=part; pa[:,1]=np.clip(np.round(sh*255),0,255)
        meshes.append({'name':name,'primitives':[{'attributes':{'POSITION':add(g,5126,'VEC3',34962,k,min=g.min(0).tolist(),max=g.max(0).tolist()),'NORMAL':add(nn,5120,'VEC3',34962,k,normalized=True),'JOINTS_0':add(top.astype(np.uint8),5121,'VEC4',34962,k),'WEIGHTS_0':add(by.astype(np.uint8),5121,'VEC4',34962,k,normalized=True),'_PARTANDSHADE':add(pa,5121,'VEC2',34962,k)},'indices':add(f.astype('<u2').ravel(),5123,'SCALAR',34963,f.size)}]})
        first=len(nodes); at={b:first+i for i,b in enumerate(used)}; ib=np.zeros((len(used),16),'<f4')
        for i,b in enumerate(used):
            here=G(np.array(J[b],float)); par=PARENT.get(b); t=here-(G(np.array(J[par],float)) if par else 0); kids=[at[x] for x in used if PARENT.get(x)==b]; nodes.append({'name':name+'-'+b,'translation':[round(float(x),5) for x in t],**({'children':kids} if kids else {})}); ib[i,[0,5,10,15]]=1; ib[i,12:15]=-here
        for l in LEGS:
            if name.endswith('Standing'):
                low=J[l+'Lower']; w_=w[:,col.index(B[l+'Lower'])]>.5; foot=np.array([low[0],v[w_][v[w_][:,2]<.05][:,1].mean(),0.]); nodes[at[l+'Lower']]['children']=[len(nodes)]; nodes.append({'name':f'{name}-{l}Foot','translation':[round(float(x),5) for x in G(foot)-G(np.array(low,float))]})
        skins.append({'joints':[at[b] for b in used],'inverseBindMatrices':add(ib,5126,'MAT4',None,len(used)),'skeleton':first}); nodes.append({'name':name+'Skin','mesh':len(meshes)-1,'skin':len(skins)-1}); nodes.append({'name':name,'children':[first,len(nodes)-1]}); roots.append(len(nodes)-1)
        print(name,'triangles',len(f),'height',v[:,2].max().round(2),'lowest',v[:,2].min().round(3),'length',np.ptp(v[:,1]).round(2),'width',np.ptp(v[:,0]).round(2))
    doc={'asset':{'version':'2.0','generator':'Darkverse build-animals.py','extras':{'coatParts':PARTS}},'extensionsUsed':['KHR_mesh_quantization'],'extensionsRequired':['KHR_mesh_quantization'],'scene':0,'scenes':[{'nodes':roots}],'nodes':nodes,'meshes':meshes,'skins':skins,'buffers':[{'byteLength':size}],'bufferViews':views,'accessors':acc}
    js=json.dumps(doc,separators=(',',':')).encode(); js+=b' '*(-len(js)%4); bi=b''.join(chunks); open(path,'wb').write(struct.pack('<4sIIII',b'glTF',2,28+len(js)+len(bi),len(js),0x4e4f534a)+js+struct.pack('<II',len(bi),0x004e4942)+bi); print('wrote',path,os.path.getsize(path)//1024,'KB')
if __name__=='__main__':
    models=[]
    for name,make in(('cow',cow),('buffalo',lambda lying:cow(lying,True)),('dog',dog)):
        for lying in(False,True): s,J=make(lying); shaded(s); models.append((name+('Lying' if lying else 'Standing'),s,J))
    write(sys.argv[1],models)
