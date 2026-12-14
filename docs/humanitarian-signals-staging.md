# Validación de Humanitarian Signals en Supabase de pruebas

**Estado**

Lista para ejecutar en staging. Registra los resultados antes de revisar la aplicación a producción. Usa un proyecto de pruebas desechable con el esquema de captura de HumanOS y cuentas ficticias.

## 1. Preparar Supabase de pruebas

1. Comprueba el identificador del proyecto en Supabase y abre su SQL Editor.
2. Si necesitas comparar el esquema con producción, ejecuta [inspect-signal-sources.sql](inspect-signal-sources.sql). Confirma que existen `public.intake_registry`, `public.needs` y `public.capabilities`, con `humanos_id` único y ambos `intake_id` únicos y vinculados al registro de captura.
3. Si staging todavía carece de la migración base, ejecuta [20261211000000_humanitarian_signals_inbox.sql](../supabase/migrations/20261211000000_humanitarian_signals_inbox.sql). Después ejecuta [20261213000000_humanitarian_signal_resources.sql](../supabase/migrations/20261213000000_humanitarian_signal_resources.sql) en **staging**.
4. Ejecuta una vez [humanitarian_signal_resources_staging_seed.sql](../supabase/tests/humanitarian_signal_resources_staging_seed.sql). Inserta una solicitud ficticia `QA-SIGNALS-NEED-02` y una oferta ficticia `HOS-C-QA-SIGNALS-02`. Sus referencias fijas hacen que repetir el script falle con la restricción de unicidad.

## 2. Habilitar solo al operador de prueba

En **Authentication → Users**, crea dos usuarios de prueba confirmados, con credenciales distintas. Copia sus UUID. En el SQL Editor de staging, sustituye ambos marcadores y ejecuta:

```sql
insert into humanos_signals_private.operators (user_id)
values ('UUID_DEL_OPERADOR'::uuid)
on conflict (user_id) do nothing;

select user_id, user_id in (
  select o.user_id from humanos_signals_private.operators o
) as can_access_signals
from (values ('UUID_DEL_OPERADOR'::uuid), ('UUID_SIN_PERMISO'::uuid)) as accounts(user_id);
```

El resultado esperado es `true` para el operador y `false` para la otra cuenta.

## 3. Comprobar la bandeja en el navegador

Desde la rama `feature/humanitarian-signals-inbox`, inicia la aplicación apuntando al proyecto de staging. Pasa las variables al proceso desde un archivo fuera del repositorio o desde el entorno del shell. Usa la URL y la clave publicable de staging. Abre `/signals`.

1. Inicia sesión como operador. Comprueba que aparecen una tarjeta **Need** con `QA-SIGNALS-NEED-02` y una **Offer** con `HOS-C-QA-SIGNALS-02`. Abre ambas y verifica sus datos ficticios registrados.
2. Selecciona la Need y pulsa **Start Review**. Recarga la página, vuelve a seleccionar la misma referencia y confirma **Under Review** y el botón **Verify Signal**.
3. Pulsa **Verify Signal**. Recarga y confirma **Verified** y el botón **Convert to Incident**.
4. Pulsa **Convert to Incident**. Anota el ID `INC-…` que aparece en el enlace o en la URL del incidente. Recarga la página del incidente y comprueba que se abre el mismo. Vuelve a `/signals`, recarga y confirma **Converted to Incident** y el enlace al mismo ID.
5. Para la Offer, pulsa **Start Review** y **Verify Signal**. Verifica que aparece **Add to Resources**. Pulsa el botón, recarga y confirma el enlace a **Resources** con la referencia `HOS-C-QA-SIGNALS-02`. Abre `/resources`, recarga y comprueba que la oferta aparece una sola vez y conserva los datos de la capacidad.
6. En un perfil de navegador separado, inicia sesión en `/signals` con la cuenta sin permiso. Debe aparecer el mensaje **Your account does not have access to the inbox** y ninguna tarjeta. Al abrir la URL del incidente con esa cuenta, debe aparecer **Could not load this incident**.

## 4. Repetir la conversión y verificar el bloqueo por API

Crea un archivo local de entorno fuera del repositorio, por ejemplo `/tmp/humanos-signals-staging.env`. Completa los valores con los de las dos cuentas ficticias y el proyecto de staging:

```dotenv
SIGNALS_STAGING_PROJECT_REF=identificador_del_proyecto
NEXT_PUBLIC_SUPABASE_URL=https://identificador_del_proyecto.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SIGNALS_STAGING_OPERATOR_EMAIL=operador@example.com
SIGNALS_STAGING_OPERATOR_PASSWORD="..."
SIGNALS_STAGING_BLOCKED_EMAIL=sinpermiso@example.com
SIGNALS_STAGING_BLOCKED_PASSWORD="..."
```

Puedes iniciar la aplicación con los mismos valores de URL y clave usando `node --env-file=/tmp/humanos-signals-staging.env node_modules/next/dist/bin/next dev`. Tras completar los pasos del navegador, ejecuta:

```sh
node --env-file=/tmp/humanos-signals-staging.env tests/humanitarian-signals-staging.mjs
```

La comprobación cuenta ambas referencias, consulta el estado con una sesión nueva y repite las dos acciones finales. Debe imprimir `PASS` si el incidente mantiene su ID, la oferta conserva una sola entrada HOS-C en Resources, la conversión directa de la oferta falla y las cinco RPC rechazan a las cuentas sin permiso y anónimas.

Para la revisión, registra el identificador de staging, las dos referencias, el estado observado tras cada recarga, el mismo ID de incidente antes y después del reintento y el resultado de acceso denegado. La migración de producción queda pendiente de esa revisión.

## 5. Contar ofertas históricas en producción

Ejecuta [count-offer-incidents.sql](count-offer-incidents.sql) con acceso de lectura a las tablas privadas. Devuelve solo el número de revisiones convertidas cuya señal clasifica como Offer o tiene una referencia HOS-C. Si ambas condiciones coinciden, cuenta la revisión una sola vez. Anota el total para decidir la corrección de esos casos. La migración nueva conserva esas revisiones.

El catálogo enlaza la referencia HOS-C con la clave primaria de `public.capabilities`. El módulo Resources del repositorio mantenía el inventario de cada incidente en memoria. La migración introduce un registro privado de enlaces y la vista de catálogo accesible desde Resources. Si el proyecto tiene otro catálogo persistente fuera del esquema suministrado, revisa [inspect-resources.sql](inspect-resources.sql) antes de promover el cambio.
