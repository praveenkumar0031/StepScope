import { useEffect } from 'react';
import ReactFlow, {
  Controls,
  Background,
  useNodesState,
  useEdgesState,
  MarkerType,
} from 'reactflow';
import type { Node, Edge } from 'reactflow';
import 'reactflow/dist/style.css';
import dagre from 'dagre';
import { usePipelineStore } from './store';
import { JobNode } from './JobNode';

const nodeTypes = {
  job: JobNode,
};

const dagreGraph = new dagre.graphlib.Graph();
dagreGraph.setDefaultEdgeLabel(() => ({}));

const getLayoutedElements = (nodes: Node[], edges: Edge[], direction = 'LR') => {
  const isHorizontal = direction === 'LR';
  dagreGraph.setGraph({ rankdir: direction, nodesep: 80, ranksep: 120 });

  nodes.forEach((node) => {
    dagreGraph.setNode(node.id, { width: 200, height: 80 });
  });

  edges.forEach((edge) => {
    dagreGraph.setEdge(edge.source, edge.target);
  });

  dagre.layout(dagreGraph);

  nodes.forEach((node) => {
    const nodeWithPosition = dagreGraph.node(node.id);
    node.targetPosition = isHorizontal ? ('left' as any) : ('top' as any);
    node.sourcePosition = isHorizontal ? ('right' as any) : ('bottom' as any);

    // Shift coordinates so it points to the top left of the node
    node.position = {
      x: nodeWithPosition.x - 100,
      y: nodeWithPosition.y - 40,
    };
    return node;
  });

  return { nodes, edges };
};

export function PipelineGraph({ onNodeClick }: { onNodeClick: (id: string) => void }) {
  const storeNodes = usePipelineStore((state) => state.nodes);
  const storeEdges = usePipelineStore((state) => state.edges);
  
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  useEffect(() => {
    const rawNodes: Node[] = storeNodes.map((n) => ({
      id: n.id,
      type: 'job',
      position: { x: 0, y: 0 },
      data: { label: n.name, status: n.status },
    }));

    const rawEdges: Edge[] = storeEdges.map((e, i) => ({
      id: `e${i}`,
      source: e.from,
      target: e.to,
      animated: storeNodes.find(n => n.id === e.from)?.status === 'running',
      style: { stroke: '#475569', strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: '#475569' },
    }));

    const { nodes: layoutedNodes, edges: layoutedEdges } = getLayoutedElements(rawNodes, rawEdges, 'LR');
    
    setNodes(layoutedNodes);
    setEdges(layoutedEdges);
  }, [storeNodes, storeEdges, setNodes, setEdges]);

  return (
    <div className="w-full h-full bg-[#05080f]">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, node) => onNodeClick(node.id)}
        fitView
        minZoom={0.5}
        maxZoom={1.5}
        defaultEdgeOptions={{ type: 'bezier' }}
      >
        <Background color="#1e293b" gap={20} size={2} />
        <Controls className="!bg-slate-900 !border-slate-800 !fill-slate-400" />
      </ReactFlow>
    </div>
  );
}
