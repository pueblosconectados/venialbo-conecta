import { useState } from "react";
import { Button, Modal, Typography } from "antd";
import { FacebookFilled, GoogleOutlined, InstagramFilled, PictureOutlined } from "@ant-design/icons";
import { formatFecha } from "../../config";
import { haCaducado } from "../../datos";
import { useCierreConAtras } from "./useCierreConAtras";

// Las fotos de Drive se borran a los tres meses, porque el espacio no es ilimitado.
const MESES_EN_DRIVE = 3;

// El último día en que se ve el botón de Drive ("2026-10-11" → "2027-01-11"), contando
// desde `desde`. Sin fecha válida no hay hasta cuándo, y el botón no se pinta: mejor
// eso que dejar un enlace que un día dará error.
const driveHasta = (desde?: string | null): string | null => {
  const dia = desde?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dia) return null;
  const [anio, mes, d] = dia.slice(1).map(Number);
  // A fin de mes, si el día no existe se queda en el último (30 nov → 28 feb)
  const ultimo = new Date(anio, mes - 1 + MESES_EN_DRIVE + 1, 0).getDate();
  const fin = new Date(anio, mes - 1 + MESES_EN_DRIVE, Math.min(d, ultimo));
  const dosCifras = (n: number) => String(n).padStart(2, "0");
  return `${fin.getFullYear()}-${dosCifras(fin.getMonth() + 1)}-${dosCifras(fin.getDate())}`;
};

// El campo se llama album_facebook, pero también vale un enlace de Instagram: el botón
// sale de la dirección. Lo que no es de Instagram se trata como Facebook, como antes.
const esInstagram = (url: string) => {
  try {
    return /(^|\.)instagram\.com$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

// «Ver más fotos» de una noticia o una actividad: en Facebook o Instagram, en Drive o en los dos.
// Mucha gente no tiene Facebook y no puede ver el álbum, de ahí el de Drive. Antes de
// abrir Drive se avisa de hasta cuándo estarán las fotos; pasado ese día el botón se
// quita solo, al visitar, sin volver a publicar la web.
export function MasFotos({
  facebook,
  drive,
  desde,
}: {
  /** Uno (noticias) o varios (actividades), cada uno con su botón. Facebook o Instagram. */
  facebook?: string | string[] | null;
  drive?: string | null;
  /** La fecha desde la que cuentan los tres meses de Drive. */
  desde?: string | null;
}) {
  const [avisoAbierto, setAvisoAbierto] = useState(false);
  useCierreConAtras(avisoAbierto, () => setAvisoAbierto(false));

  const hasta = drive ? driveHasta(desde) : null;
  const conDrive = !!hasta && !haCaducado(hasta);
  const enFacebook = [facebook ?? []].flat().filter(Boolean);
  if (!enFacebook.length && !conDrive) return null;

  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
      {enFacebook.map((url) => {
        const instagram = esInstagram(url);
        // Numerados por red: «Facebook (1)», «Facebook (2)», «Instagram»
        const deLaRed = enFacebook.filter((u) => esInstagram(u) === instagram);
        return (
          <Button
            key={url}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            icon={instagram ? <InstagramFilled /> : <FacebookFilled />}
          >
            Ver más fotos en {instagram ? "Instagram" : "Facebook"}
            {deLaRed.length > 1 && ` (${deLaRed.indexOf(url) + 1})`}
          </Button>
        );
      })}
      {conDrive && (
        <>
          <Button icon={<GoogleOutlined />} onClick={() => setAvisoAbierto(true)}>
            Ver más fotos en Drive
          </Button>
          <Modal
            open={avisoAbierto}
            title="Fotos disponibles por tiempo limitado"
            onCancel={() => setAvisoAbierto(false)}
            footer={[
              <Button key="cancelar" onClick={() => setAvisoAbierto(false)}>
                Cancelar
              </Button>,
              <Button
                key="ver"
                type="primary"
                href={drive!}
                target="_blank"
                rel="noopener noreferrer"
                icon={<PictureOutlined />}
                onClick={() => setAvisoAbierto(false)}
              >
                Ver las fotos
              </Button>,
            ]}
          >
            <Typography.Paragraph style={{ fontSize: 16, marginBottom: 0 }}>
              Estas fotos estarán disponibles hasta el <strong>{formatFecha(`${hasta}T00:00`)}</strong>.
              No tenemos espacio para guardarlas siempre, así que si quieres alguna,
              descárgala antes de esa fecha.
            </Typography.Paragraph>
          </Modal>
        </>
      )}
    </div>
  );
}
