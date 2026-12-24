import { FiAlertCircle } from 'react-icons/fi';

export default function PreviewStatus({ status, errorText }: { status: 'loading' | 'error'; errorText: string }) {
    if (status === 'loading') return <div className="dpv-status"><div className="spinner" role="status" aria-label="Cargando documento" /></div>;
    return (
        <div className="dpv-status" role="alert">
            <FiAlertCircle size={32} />
            <p>{errorText}</p>
        </div>
    );
}
