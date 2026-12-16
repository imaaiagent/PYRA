// A reviewed Privy identity is not an active signer or funded wallet.
export function gasWalletDisplay(review,legacy,loading=false,failed=false){
 if(loading)return {status:"Checking wallet status…",address:null,source:null};
 if(failed)return {status:"Wallet status unavailable",address:null,source:null};
 if(review?.status==="review_saved"||review?.status==="review_available"){
  if(!/^0x[0-9a-f]{40}$/i.test(review.gasWallet||"")||review.paymentAuthorized!==false||review.broadcast!==false||legacy?.gasWallet)return {status:"Wallet identity requires review",address:null,source:null};
  return {status:review.status==="review_saved"?"Identity linked · execution disabled":"Wallet created · owner review required",address:review.gasWallet,source:"Privy"};
 }
 return {status:({not_requested:"Not provisioned",request_pending:"Request pending",provisioned_unverified:"Provisioned · signer not verified",schema_unavailable:"Setup unavailable",unavailable:"Status unavailable"})[legacy?.status]??"Status unavailable",address:legacy?.gasWallet??null,source:legacy?.gasWallet?"KMS":null};
}
