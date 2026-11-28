export type RunTrace={status?:string;jobState?:string;retryAt?:string|null;entries:Array<{agent_name:string;status:string;output_summary:Record<string,unknown>}>};
export const progressStages=[{name:"Plan",agents:["WebResearchAgent","EditorialPlanner","TrendSynthesizerAgent"]},{name:"Evidence",agents:["EvidenceGrounderAgent"]},{name:"Write",agents:["TejasVoiceAgent"]},{name:"Review",agents:["ComplianceAuditorAgent"]}];
export const isRunningStatus=(status?:string)=>status==="running"||status==="queued";
export function studioProgress(trace:RunTrace){
  const last=trace.entries.filter(entry=>progressStages.some(stage=>stage.agents.includes(entry.agent_name))).at(-1);
  const stageIndex=last?progressStages.findIndex(stage=>stage.agents.includes(last.agent_name)):0;
  const states:Array<"done"|"failed"|"waiting"|"active">=progressStages.map((stage,index)=>{
    if(trace.status==="completed")return "done";
    const event=trace.entries.filter(entry=>stage.agents.includes(entry.agent_name)).at(-1);
    if(event && (event.status==="success"||event.status==="retried")&&!event.output_summary.error)return "done";
    if(index===stageIndex && trace.status==="failed")return "failed";
    return "waiting";
  });
  let label="Ready to start";
  if(trace.status==="completed")label="Draft ready for review";
  else if(trace.status==="cancelled")label="Request cancelled";
  else if(trace.status==="failed")label="Request needs attention";
  else if(trace.status==="awaiting_formula_selection")label="Choose a writing structure to continue";
  else if(trace.jobState==="retry")label=`Retry scheduled · ${progressStages[stageIndex].name.toLowerCase()}`;
  else if(trace.status==="queued")label="Waiting for the drafting worker";
  else if(trace.status==="running")label=last?`Working · last update: ${progressStages[stageIndex].name.toLowerCase()}`:"Preparing your brief";
  if(trace.status==="running"){const next=states.findIndex(state=>state==="waiting");if(next>=0)states[next]="active";}
  return {label,states};
}
