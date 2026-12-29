// Download the detector on demand. Only the cropped JPEG leaves the browser on Save.
const visionRoot='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const model='https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
async function detect(canvas){
  let detector;
  try {
    const {FaceDetector,FilesetResolver}=await import(visionRoot+'/vision_bundle.mjs');
    const files=await FilesetResolver.forVisionTasks(visionRoot+'/wasm');
    detector=await FaceDetector.createFromOptions(files,{
      baseOptions:{modelAssetPath:model},runningMode:'IMAGE',minDetectionConfidence:0.72
    });
    return detector.detect(canvas).detections;
  } catch {
    throw new Error('Photo check unavailable. Check your connection and try again.');
  } finally {detector?.close();}
}

export async function makePortrait(file) {
  if(!['image/jpeg','image/webp','image/png'].includes(file.type)||file.size>10*1024*1024)
    throw new Error('Choose a JPG, PNG or WebP up to 10 MB.');
  const bitmap=await createImageBitmap(file).catch(()=>null);
  if(!bitmap) throw new Error('Could not read that photo.');
  const frame=document.createElement('canvas');
  const scale=Math.min(1,1024/Math.max(bitmap.width,bitmap.height));
  frame.width=Math.round(bitmap.width*scale);
  frame.height=Math.round(bitmap.height*scale);
  const ctx=frame.getContext('2d');
  ctx.fillStyle='white';
  ctx.fillRect(0,0,frame.width,frame.height);
  ctx.drawImage(bitmap,0,0,frame.width,frame.height);
  bitmap.close();
  if(Math.min(frame.width,frame.height)<180) throw new Error('Choose a higher resolution photo.');
  const faces=await detect(frame);
  if(faces.length!==1) throw new Error('Choose a clear photo of just your face, facing the camera.');
  const {originX:x,originY:y,width:w,height:h}=faces[0].boundingBox;
  if(Math.min(w,h)<80||x<0||y<0||x+w>frame.width||y+h>frame.height)
    throw new Error('Move closer and keep your whole face in view.');
  const side=Math.min(frame.width,frame.height,Math.max(w,h)*1.8);
  const left=Math.max(0,Math.min(frame.width-side,x+w/2-side/2));
  const top=Math.max(0,Math.min(frame.height-side,y+h/2-side/2));
  const photo=document.createElement('canvas');
  photo.width=photo.height=192;
  const out=photo.getContext('2d');
  out.drawImage(frame,left,top,side,side,0,0,192,192);
  const pixels=out.getImageData(48,48,96,96).data;
  let brightness=0,detail=0;
  for(let i=4;i<pixels.length;i+=4){
    brightness+=pixels[i+1];
    detail+=Math.abs(pixels[i+1]-pixels[i-3]);
  }
  if(brightness/(96*96)<26||brightness/(96*96)>237||detail/(96*96)<2)
    throw new Error('Choose a sharper photo with even lighting.');
  return photo.toDataURL('image/jpeg',0.84).split(',')[1];
}
