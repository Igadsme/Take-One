import {DB} from '../common/policy';
/** Unlink stored media and enqueue deletion in the same DB transaction. */
export async function deleteMedia(tx:DB,id:string){
 const media=await tx.media.findUnique({where:{id}});if(!media)return;
 await tx.userProfile.updateMany({where:{photoKey:media.key},data:{photoKey:null}});
 await tx.message.updateMany({where:{mediaId:id},data:{mediaId:null}});
 await tx.job.upsert({where:{dedupeKey:'media-delete:'+id},create:{kind:'DELETE_MEDIA',runAt:new Date(),payload:{key:media.key},dedupeKey:'media-delete:'+id},update:{}});
 await tx.media.delete({where:{id}});
}
