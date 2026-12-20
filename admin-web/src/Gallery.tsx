import {useRef,useState} from 'react'

type Product={id:number,version:number,image:string,photos:number[],state:string}
type Album={version:number,revision:string,images:string[]}
const png=(data:string)=>'data:image/png;base64,'+data

async function readImage(file:File) {
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024)
    throw Error('请选择 5 MB 以内的 PNG、JPG 或 WebP 图片。')
  const uri=URL.createObjectURL(file)
  try {
    const img=new Image()
    img.src=uri
    try {await img.decode()}catch{throw Error('无法读取图片，请检查文件是否完整。')}
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight))
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale))
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
    const context=canvas.getContext('2d')
    if(!context)throw Error('无法处理图片，请更换浏览器。')
    context.drawImage(img,0,0,canvas.width,canvas.height)
    const data=canvas.toDataURL('image/png').split(',')[1]
    if(!data||atob(data).length>512000)throw Error('转换后超过 500 KB，请缩小图片后重试。')
    return data
  } finally {URL.revokeObjectURL(uri)}
}

export default function Gallery({product,expired}:{product:Product,expired:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const [saved,setSaved]=useState<Album>()
  const [images,setImages]=useState<string[]>([])
  const [active,select]=useState(0)
  const [busy,wait]=useState(false)
  const [notice,tell]=useState('')
  const [conflict,stale]=useState(false)
  const [closing,confirmClose]=useState(false)
  const [updated,mark]=useState(false)
  const dirty=saved&&(images.length!==saved.images.length||images.some((v,i)=>v!==saved.images[i]))
  const endpoint='/api/admin/products/'+product.id+'/photos'
  const target=useRef(0)

  async function sync(save=false){
    wait(true);tell('');confirmClose(false)
    try {
      const res=await fetch(endpoint+(save?'':'?version='+product.version),save?{
        method:'PUT',headers:{'Content-Type':'application/json','X-Shop-Request':'1'},
        body:JSON.stringify({version:product.version,revision:saved?.revision,images})
      }:{})
      if(res.status===401)return expired()
      if(res.status===409){
        stale(true)
        tell(save?'图片或商品版本已变化，未覆盖其他修改。请重新加载。':'当前商品版本已变化，请关闭并刷新商品。')
        return
      }
      if(!res.ok)throw Error()
      const data:Album=await res.json()
      setSaved(data);setImages(data.images);select(0);stale(false)
      if(save){mark(true);dialog.current?.close()}
    }catch{tell(save?'保存结果未知，请重新加载核对。':'读取附图失败，请重新加载。');stale(true)}
    finally{wait(false)}
  }

  function pick(index:number){target.current=index;input.current?.click()}
  async function upload(file:File){
    wait(true);tell('')
    try {
      const data=await readImage(file)
      if(images.includes(data)||data===product.image)throw Error('该图片已在图集中，请选择其他图片。')
      const next=images.slice()
      next[target.current]=data
      setImages(next);select(target.current)
    }catch(e){tell(e instanceof Error?e.message:'图片读取失败')}
    finally{wait(false)}
  }
  function move(step:number){
    const next=images.slice()
    const dest=active+step
    next.splice(dest,0,...next.splice(active,1))
    setImages(next);select(dest);tell('')
  }
  function close(){
    if(busy)return
    if(dirty)confirmClose(true)
    else dialog.current?.close()
  }

  return <div className="photo-manager">
    <div className="photo-entry">
      <div><strong>商品图片</strong><small>1 张主图 · {saved?.images.length??product.photos?.length??0} 张附图</small></div>
      <button type="button" className="plain" onClick={()=>{
        mark(false);setSaved(undefined);setImages([]);dialog.current?.showModal();void sync()
      }}>管理图片</button>
    </div>
    {updated&&<p role="status">{product.state==='LIVE'?'图片已保存，刷新店铺商品页即可查看。':'图片已保存，发布此版本后买家可见。'}</p>}
    <dialog ref={dialog} aria-label="管理商品图片" onCancel={e=>{e.preventDefault();close()}}>
      <header><h2>管理商品图片</h2><button className="plain" disabled={busy} onClick={close}>关闭</button></header>
      <p>主图保持不变。按下方顺序展示，最多 4 张附图。</p>
      <p role="status">{busy?'正在处理图片…':notice}</p>
      {conflict&&<button disabled={busy} onClick={()=>sync()}>重新加载</button>}
      {closing?<div className="photo-actions"><strong>放弃未保存的图片修改？</strong>
        <button className="plain" onClick={()=>confirmClose(false)}>继续编辑</button>
        <button onClick={()=>dialog.current?.close()}>放弃修改</button></div>:
      saved&&<fieldset disabled={busy||conflict}>
        <img className="photo-view" src={png(images[active]||product.image)} alt={images.length?'附图预览':'主图预览'}/>
        <div className="photo-strip">
          {images.map((data,i)=><button className="plain" key={i} aria-label={'预览附图 '+(i+1)} aria-pressed={i===active}
            onClick={()=>{select(i);tell('')}}><img alt="" src={png(data)}/></button>)}
          {images.length<4&&<button className="plain add-photo" onClick={()=>pick(images.length)}>添加附图</button>}
        </div>
        <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const file=e.target.files?.[0];e.target.value=''
          if(file)void upload(file)
        }}/>
        {!!images.length&&<div className="photo-actions">
          <button className="plain" disabled={!active} onClick={()=>move(-1)}>前移</button>
          <button className="plain" disabled={active===images.length-1} onClick={()=>move(1)}>后移</button>
          <button className="plain" onClick={()=>pick(active)}>替换图片</button>
          <button className="plain" onClick={()=>{setImages(images.filter((_,i)=>i!==active));select(0);tell('')}}>移除</button>
        </div>}
        <small>支持 PNG、JPG、WebP，单张原图最多 5 MB。保存前可预览调整。</small>
        <footer><span>{dirty?'有未保存的修改':'当前展示顺序'}</span>
          <button disabled={!dirty} onClick={()=>sync(true)}>保存图片</button></footer>
      </fieldset>}
    </dialog>
  </div>
}
