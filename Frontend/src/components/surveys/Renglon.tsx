import { useLayoutEffect, useRef } from 'react';

/**
 * Un renglón que crece con lo escrito. Sin saltos de línea: Enter pasa al campo
 * siguiente. Con `multilinea`, Enter es un salto, como en cualquier texto.
 */
export default function Renglon({ onEnter, multilinea = false, ...props }: {
    onEnter?: () => void;
    multilinea?: boolean;
} & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
    const ref = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
    }, [props.value]);
    return (
        <textarea
            ref={ref}
            rows={1}
            {...props}
            onKeyDown={(e) => {
                if (multilinea || e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                onEnter?.();
            }}
        />
    );
}
