import React,{useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import App from "./AgentEconomy.jsx";
import LocalOperatorPayment from "./LocalOperatorPayment.jsx";
function Root(){
 const [hash,H]=useState(location.hash);
 useEffect(()=>{const change=()=>H(location.hash);window.addEventListener("hashchange",change);return()=>window.removeEventListener("hashchange",change);},[]);
 const match=/^#local-settlement\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(hash);
 return match?<LocalOperatorPayment key={match[1]} jobId={match[1]}/>:<App/>;
}
createRoot(document.getElementById("root")).render(<Root/>);
