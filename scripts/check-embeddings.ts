import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createLocalEmbeddingClient,cosineSimilarity,MODEL_KEY,NATIVE_DIMENSIONS } from "../src/lib/candidate-matching/embeddings";

// Fixed synthetic inputs only. This diagnostic never opens a database or reads
// account/profile data and does not call a paid embedding API.
async function main() {
  const client=createLocalEmbeddingClient(),started=performance.now();
  const target=await client.embed("Build customer-facing React interfaces with reusable components, accessibility and frontend TypeScript.");
  const firstLoadMs=Math.round(performance.now()-started);
  const related=await client.embed("Implemented responsive web screens and reusable React UI components. TypeScript and CSS frontend development.");
  const unrelated=await client.embed("Prepared soil surveys and planned irrigation schedules for agricultural field operations.");
  const relatedScore=cosineSimilarity(target.vector,related.vector),unrelatedScore=cosineSimilarity(target.vector,unrelated.vector);
  assert.equal(target.vector.length,NATIVE_DIMENSIONS);
  assert(relatedScore>unrelatedScore+0.15,"Synthetic semantic ordering did not pass.");
  console.log(JSON.stringify({check:"local-embeddings",syntheticOnly:true,model:MODEL_KEY,platform:process.platform,arch:process.arch,node:process.version,nativeDimensions:target.vector.length,relatedScore,unrelatedScore,firstLoadMs,totalMs:Math.round(performance.now()-started),residentMiB:Math.round(process.memoryUsage().rss/1024/1024),passed:true}));
}

main().catch(()=>{
  console.error("Synthetic local-embedding check failed. No account data was accessed; model/network details are omitted.");
  process.exitCode=1;
});
