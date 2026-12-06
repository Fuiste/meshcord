import { parseRepeaterNeighbors } from '../../shared/meshcoreNeighbors';

export function RepeaterNeighbors({ reply }: { reply: string }) {
  const nodes = parseRepeaterNeighbors(reply);
  if (!nodes) return <pre>{reply}</pre>;
  if (!nodes.length) return <p>the repeater reported no neighbors.</p>;
  return (
    <table className="node-neighbors">
      <caption>neighbors reported by this repeater</caption>
      <thead>
        <tr>
          <th scope="col">key prefix</th>
          <th scope="col">heard before reply</th>
          <th scope="col">snr</th>
        </tr>
      </thead>
      <tbody>
        {nodes.map(({ prefix, ageSeconds, snrDb }, i) => (
          <tr key={i}>
            <td>
              <code>{prefix}…</code>
            </td>
            <td>{ageSeconds} s</td>
            <td>{snrDb} dB</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
