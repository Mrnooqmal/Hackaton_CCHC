import type { CasoResumen } from '../../api/client';
import CasoEnRepositorio from './CasoEnRepositorio';

export default function ListaDeCasos({ casos }: { casos: CasoResumen[] }) {
    return (
        <div className="repo-doc-list">
            {casos.map((c) => <CasoEnRepositorio key={c.incidentId} caso={c} />)}
        </div>
    );
}
