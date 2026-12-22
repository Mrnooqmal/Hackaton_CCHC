import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import '../css/equipo.css';

function IconoLinkedin() {
    return (
        <svg viewBox="0 0 448 512" aria-hidden="true" focusable="false">
            <path fill="currentColor" d="M416 32H31.9C14.3 32 0 46.5 0 64.3v383.4C0 465.5 14.3 480 31.9 480H416c17.6 0 32-14.5 32-32.3V64.3c0-17.8-14.4-32.3-32-32.3zM135.4 416H69V202.2h66.5V416zm-33.2-243c-21.3 0-38.5-17.3-38.5-38.5S80.9 96 102.2 96c21.2 0 38.5 17.3 38.5 38.5 0 21.3-17.2 38.5-38.5 38.5zm282.1 243h-66.4V312c0-24.8-.5-56.7-34.5-56.7-34.6 0-39.9 27-39.9 54.9V416h-66.4V202.2h63.7v29.2h.9c8.9-16.8 30.6-34.5 62.9-34.5 67.2 0 79.7 44.3 79.7 101.9V416z" />
        </svg>
    );
}

const EQUIPO: { nombre: string; rol: string; detalle?: string[]; linkedin: string }[] = [
    {
        nombre: 'Adrean Torres Fonseca',
        rol: 'Integrante del equipo',
        linkedin: 'https://www.linkedin.com/in/adrean-torres-fonseca/',
    },
    {
        nombre: 'Benjamín Sánchez Torres',
        rol: 'Integrante del equipo',
        linkedin: 'https://www.linkedin.com/in/benjam%C3%ADn-s%C3%A1nchez-torres-4aa71a2a6/',
    },
    {
        nombre: 'Benjamín Pinto Faúndez',
        rol: 'Integrante del equipo',
        linkedin: 'https://www.linkedin.com/in/benjamin-pinto-faundez/',
    },
    {
        nombre: 'Alonso Cárdenas Paz',
        rol: 'Integrante del equipo',
        linkedin: 'https://www.linkedin.com/in/alonso-c%C3%A1rdenas-paz/',
    },
];

const DECISIONES: { titulo: string; texto: string }[] = [
    {
        titulo: 'Firmar sin señal',
        texto: 'En muchas obras no hay señal. La firma se toma en terreno, queda guardada en el equipo y se sincroniza al recuperar la conexión.',
    },
    {
        titulo: 'Ordenar todo por obra',
        texto: 'Una empresa gestiona varias obras a la vez, con cuadrillas y personas que cambian. Por eso las firmas, los documentos, las charlas y las capacitaciones se ordenan por obra.',
    },
    {
        titulo: 'Definir hasta dónde llega el sistema',
        texto: 'Build & Serve custodia la evidencia preventiva que pide el Formulario Único de Fiscalización (FUF). No valida el contenido de los documentos, porque esa responsabilidad es de cada empresa.',
    },
    {
        titulo: 'Proteger contraseñas y PIN',
        texto: 'Se guardan con hash scrypt, una sal por usuario y un secreto adicional fuera de la base de datos. Así, una copia de la base no basta para averiguar una clave.',
    },
    {
        titulo: 'Comprobar cada despliegue',
        texto: 'El servidor se actualiza solo desde un commit publicado y si pasan todas sus pruebas automáticas. Después comparamos archivo por archivo lo desplegado con ese commit y corremos una prueba completa contra el ambiente real.',
    },
    {
        titulo: 'Separar pruebas y producción',
        texto: 'Son dos ambientes con datos y alarmas de operación propios. Un error durante las pruebas no toca la información de las empresas.',
    },
];

export default function Equipo() {
    useTheme();

    useEffect(() => {
        const el = document.documentElement;
        el.style.overflow = 'hidden';
        return () => { el.style.overflow = ''; };
    }, []);

    return (
        <div className="eq-root">
            <header className="eq-hero">
                <div className="eq-hero-photo">
                    <img
                        src="/TheCodeCookers2.jpeg"
                        alt="Los cuatro integrantes de The Code Cookers abrazados, con credenciales de la hackatón"
                        width={1024}
                        height={732}
                    />
                </div>
                <div className="eq-scrim" aria-hidden="true" />

                <div className="eq-wrap eq-hero-inner">
                    <div className="eq-top">
                        <Link to="/" className="eq-wordmark" aria-label="Build & Serve, ir a la plataforma">
                            <span className="eq-wordmark-build">Build</span>
                            <span className="eq-wordmark-amp">&amp;</span>
                            <span className="eq-wordmark-serve">Serve</span>
                        </Link>
                        <Link to="/" className="eq-back">Ir a la plataforma</Link>
                    </div>

                    <div className="eq-hero-copy">
                        <h1 className="eq-title">The Code Cookers</h1>
                        <p className="eq-lead">
                            Somos cuatro estudiantes de la primera generación de Ingeniería Civil en Informática e
                            Innovación Tecnológica de la Universidad del Desarrollo. Diseñamos y operamos{' '}
                            <strong>Build &amp; Serve</strong>, la plataforma donde las constructoras firman y
                            conservan la evidencia preventiva de sus obras.
                        </p>
                    </div>

                    <dl className="eq-rotulo">
                        <div>
                            <dt>Proyecto</dt>
                            <dd>Build &amp; Serve</dd>
                        </div>
                        <div>
                            <dt>Origen</dt>
                            <dd>Hackatón Seguridad Sin Papeleo</dd>
                        </div>
                        <div>
                            <dt>Organizaron</dt>
                            <dd>CChC y CommunityOS</dd>
                        </div>
                        <div>
                            <dt>Resultado</dt>
                            <dd>Primer lugar</dd>
                        </div>
                        <div>
                            <dt>Casa de estudios</dt>
                            <dd>Universidad del Desarrollo</dd>
                        </div>
                    </dl>
                </div>
            </header>

            <main>
                <section className="eq-section" aria-labelledby="eq-decisiones">
                    <div className="eq-wrap eq-split">
                        <div className="eq-intro">
                            <h2 id="eq-decisiones" className="eq-h2">Cómo decidimos</h2>
                            <p className="eq-p">
                                Antes de construir una función analizamos cómo se trabaja en la obra y qué
                                consecuencias tiene que el sistema falle ahí. Estas son seis decisiones de
                                Build &amp; Serve y el motivo de cada una.
                            </p>
                        </div>
                        <ul className="eq-decisions">
                            {DECISIONES.map((d) => (
                                <li key={d.titulo}>
                                    <h3 className="eq-h3">{d.titulo}</h3>
                                    <p className="eq-p">{d.texto}</p>
                                </li>
                            ))}
                        </ul>
                    </div>
                </section>

                <section className="eq-section eq-section--band" aria-labelledby="eq-historia">
                    <div className="eq-wrap">
                        <h2 id="eq-historia" className="eq-h2">Historia del proyecto</h2>
                        <ol className="eq-timeline">
                            <li>
                                <p className="eq-date">Diciembre de 2025 a enero de 2026</p>
                                <div>
                                    <h3 className="eq-h3">Primer lugar en la hackatón</h3>
                                    <p className="eq-p">
                                        Ganamos Seguridad Sin Papeleo, la hackatón de la Cámara Chilena de la
                                        Construcción (CChC), con la primera versión de Build &amp; Serve.
                                    </p>
                                    <figure className="eq-figure eq-figure--single">
                                        <img
                                            src="/TheCodeCookers1.jpeg"
                                            alt="El equipo en el escenario con el cartel del primer lugar de la hackatón Seguridad Sin Papeleo, junto a dos personas de la organización"
                                            width={1600}
                                            height={1280}
                                            loading="lazy"
                                        />
                                        <figcaption>Entrega del primer lugar.</figcaption>
                                    </figure>
                                </div>
                            </li>
                            <li>
                                <p className="eq-date">Abril de 2026</p>
                                <div>
                                    <h3 className="eq-h3">Piloto con la CChC</h3>
                                    <p className="eq-p">
                                        Iniciamos el piloto como equipo de desarrollo, con reuniones semanales con la Cámara.
                                    </p>
                                </div>
                            </li>
                            <li>
                                <p className="eq-date">Mediados de 2026</p>
                                <div>
                                    <h3 className="eq-h3">Validación en obra</h3>
                                    <p className="eq-p">
                                        Probamos el sistema durante unos tres meses en una obra real de
                                        Constructora EBCO.
                                    </p>
                                </div>
                            </li>
                            <li>
                                <p className="eq-date">2026</p>
                                <div>
                                    <h3 className="eq-h3">Validación legal</h3>
                                    <p className="eq-p">
                                        Revisamos con la Dirección del Trabajo los aspectos legales de la firma
                                        electrónica que usa el sistema.
                                    </p>
                                </div>
                            </li>
                            <li>
                                <p className="eq-date">6 de octubre de 2026</p>
                                <div>
                                    <h3 className="eq-h3">Lanzamiento oficial</h3>
                                    <p className="eq-p">
                                        Presentamos Build &amp; Serve en el Seminario Nacional de la Semana de la
                                        Seguridad y Salud Laboral de la CChC.
                                    </p>
                                    <div className="eq-figures">
                                        <figure className="eq-figure">
                                            <img
                                                src="/equipo-img/lanzamiento-presentacion.jpg"
                                                alt="Un integrante del equipo presenta en el escenario, delante de una pantalla que explica el trabajo con el Formulario Único de Fiscalización"
                                                width={1024}
                                                height={682}
                                                loading="lazy"
                                            />
                                            <figcaption>Presentación de la plataforma en el seminario.</figcaption>
                                        </figure>
                                        <figure className="eq-figure">
                                            <img
                                                src="/equipo-img/lanzamiento-equipo.jpg"
                                                alt="Los cuatro integrantes del equipo en el escenario, uno con un galardón en forma de grúa, junto a un hombre de traje azul"
                                                width={1024}
                                                height={682}
                                                loading="lazy"
                                            />
                                            <figcaption>El equipo en el escenario del seminario.</figcaption>
                                        </figure>
                                    </div>
                                </div>
                            </li>
                            <li>
                                <p className="eq-date">3 de diciembre de 2026</p>
                                <div>
                                    <h3 className="eq-h3">Marcha blanca</h3>
                                    <p className="eq-p">
                                        Llevamos Build &amp; Serve a constructoras de Santiago y regiones.
                                    </p>
                                </div>
                            </li>
                        </ol>
                    </div>
                </section>

                <section className="eq-section" aria-labelledby="eq-marcha">
                    <div className="eq-wrap eq-split">
                        <div className="eq-intro">
                            <h2 id="eq-marcha" className="eq-h2">Marcha blanca en seis regiones</h2>
                            <p className="eq-p">
                                Cada empresa recibe tres visitas presenciales, entre diciembre de 2026 y febrero de
                                2027; la última es de cierre. Nos dividimos en dos duplas para cubrir el país, con el
                                acompañamiento de profesionales de la CChC.
                            </p>
                        </div>
                        <div>
                            <dl className="eq-figures-num">
                                <div>
                                    <dt>empresas constructoras</dt>
                                    <dd>17</dd>
                                </div>
                                <div>
                                    <dt>personas en sus obras</dt>
                                    <dd><span aria-hidden="true">~</span><span className="eq-sr">unas </span>500</dd>
                                </div>
                            </dl>
                            <p className="eq-cut">Cifras al 20 de diciembre de 2026.</p>

                            <h3 className="eq-h3 eq-places-title">Inicio por zona, diciembre de 2026</h3>
                            <dl className="eq-places">
                                <div>
                                    <dt>Región Metropolitana</dt>
                                    <dd>3 de diciembre</dd>
                                </div>
                                <div>
                                    <dt>Puerto Montt y Arica</dt>
                                    <dd>4 de diciembre</dd>
                                </div>
                                <div>
                                    <dt>Magallanes</dt>
                                    <dd>10 y 11 de diciembre</dd>
                                </div>
                                <div>
                                    <dt>Concepción</dt>
                                    <dd>17 de diciembre</dd>
                                </div>
                                <div>
                                    <dt>Ñuble</dt>
                                    <dd>18 de diciembre</dd>
                                </div>
                            </dl>
                        </div>
                    </div>
                </section>

                <section className="eq-section eq-section--band" aria-labelledby="eq-equipo">
                    <div className="eq-wrap">
                        <h2 id="eq-equipo" className="eq-h2">El equipo</h2>
                        <ul className="eq-team">
                            {EQUIPO.map((p) => (
                                <li key={p.nombre}>
                                    <div>
                                        <h3 className="eq-name">{p.nombre}</h3>
                                        <p className="eq-p">{p.rol}</p>
                                        {p.detalle?.map((linea) => (
                                            <p key={linea} className="eq-p">{linea}</p>
                                        ))}
                                    </div>
                                    <a
                                        href={p.linkedin}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="eq-linkedin"
                                        aria-label={`Ver perfil en LinkedIn de ${p.nombre} (se abre en una pestaña nueva)`}
                                    >
                                        <IconoLinkedin />
                                        Ver perfil en LinkedIn
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </div>
                </section>

                <section className="eq-section" aria-labelledby="eq-gracias">
                    <div className="eq-wrap eq-split">
                        <h2 id="eq-gracias" className="eq-h2">Agradecimientos</h2>
                        <p className="eq-p eq-p--wide">
                            A la Cámara Chilena de la Construcción, que nos dio acceso a expertos de la industria
                            durante el desarrollo del sistema. A CommunityOS, que organizó la hackatón junto a la Cámara. A la
                            Universidad del Desarrollo, donde estudiamos.
                        </p>
                    </div>
                </section>
            </main>

            <footer className="eq-foot">
                <div className="eq-wrap">The Code Cookers, equipo desarrollador de Build &amp; Serve.</div>
            </footer>
        </div>
    );
}
