// Privy GET key_quorums returns authorization_keys, not the creation
// request's public_keys. Verify the exact dedicated one-member quorum;
// reject user members, nested quorums, multiple keys or ambiguous shapes.
import {createPublicKey} from "node:crypto";
const deny=()=>Error("Runtime quorum identity mismatch");
const noMembers=v=>v===undefined||v===null||(Array.isArray(v)&&v.length===0);
export function runtimeQuorumPublicKey(q,signerId){
 if(!q||q.id!==signerId||q.authorization_threshold!==1||!Array.isArray(q.authorization_keys)||q.authorization_keys.length!==1||!noMembers(q.user_ids)||!noMembers(q.key_quorum_ids)||q.public_keys!==undefined)throw deny();
 const value=q.authorization_keys[0]?.public_key;
 if(typeof value!=="string"||value.length>2048||!/^[A-Za-z0-9+/=\r\n]+$/.test(value))throw deny();
 const encoded=value.replace(/[\r\n]/g,""),bytes=Buffer.from(encoded,"base64");
 if(bytes.toString("base64")!==encoded)throw deny();
 const key=createPublicKey({key:bytes,format:"der",type:"spki"});
 if(key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="prime256v1"||!key.export({format:"der",type:"spki"}).equals(bytes))throw deny();
 return encoded;
}
export function assertRuntimeQuorum(q,signerId,expected){
 if(runtimeQuorumPublicKey(q,signerId)!==expected)throw deny();
}
