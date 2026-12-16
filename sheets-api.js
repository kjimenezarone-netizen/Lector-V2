
const SheetsAPI = {
    eventSession: null,
    pendingSession: null,
    generation: 0,

    async request(payload) {
        if (!ReaderConfig.apiUrl) {
            throw new Error(
                'El servicio de estadísticas no está configurado.'
            );
        }

        const response = await fetch(ReaderConfig.apiUrl, {
            method: 'POST',

            credentials: ReaderConfig.withCredentials
                ? 'include'
                : 'omit',

            headers: {
                'Content-Type': 'text/plain;charset=UTF-8'
            },

            body: JSON.stringify(payload),
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            signal: AbortSignal.timeout(20000)
        });

        if (!response.ok) {
            throw new Error(
                'El servicio de estadísticas no respondió correctamente.'
            );
        }

        let data;

        try {
            data = await response.json();
        } catch {
            throw new Error(
                'No se confirmó el acceso al servicio de estadísticas.'
            );
        }

        if (
            !data ||
            typeof data !== 'object' ||
            Array.isArray(data) ||
            typeof data.status !== 'string'
        ) {
            throw new Error(
                'El servidor devolvió una respuesta no válida.'
            );
        }

        return data;
    },

    async telemetryToken() {
        if (
            this.eventSession?.expires >
            Date.now() + 5000
        ) {
            return this.eventSession.token;
        }

        if (!this.pendingSession) {
            const generation = this.generation;

            const pending = this.request({
                accion: 'TELEMETRY_SESSION'
            }).then(data => {
                if (
                    generation !== this.generation ||
                    data.status !== 'ok' ||
                    typeof data.token !== 'string' ||
                    !/^[a-f0-9]{64}$/i.test(data.token) ||
                    !Number.isFinite(data.expires) ||
                    data.expires <= Date.now()
                ) {
                    throw new Error(
                        'La cuenta institucional no tiene acceso al registro de estadísticas.'
                    );
                }

                this.eventSession = data;
                return data.token;

            }).finally(() => {
                if (this.pendingSession === pending) {
                    this.pendingSession = null;
                }
            });

            this.pendingSession = pending;
        }

        return this.pendingSession;
    },

    reset() {
        this.generation++;
        this.eventSession = null;
        this.pendingSession = null;
    },

    async event(action, metadata) {
        if (
            !ReaderConfig.apiUrl ||
            ReaderConfig.telemetryMode === 'OFF' ||
            !metadata?.intendencia
        ) {
            return;
        }

        const actions = [
            'VISUALIZACIÓN',
            'DESCARGAR_EXCEL',
            'ERROR',
            'FORMATO_DESCONOCIDO'
        ];

        const modules = [
            'TR',
            'TR5',
            'TR6',
            'TR5_TR6',
            'RUC'
        ];

        const registros = metadata.registros ?? 0;
        const archivos = metadata.archivos ?? 0;

        if (
            !actions.includes(action) ||
            !modules.includes(metadata.modulo) ||
            typeof metadata.intendencia !== 'string' ||
            !Number.isSafeInteger(registros) ||
            registros < 0 ||
            registros > 60000 ||
            !Number.isSafeInteger(archivos) ||
            archivos < 0 ||
            archivos > 20
        ) {
            return;
        }

        const generation = this.generation;

        try {
            const payload = {
                eventId: crypto.randomUUID(),
                intendencia: metadata.intendencia,
                modulo: metadata.modulo,
                accion: action,
                registros,
                archivos
            };

            if (
                ReaderConfig.telemetryMode === 'INSTITUTIONAL'
            ) {
                payload.token = await this.telemetryToken();
            }

            if (generation !== this.generation) {
                return;
            }

            const result = await this.request(payload);

            if (generation !== this.generation) {
                return;
            }

            if (result.status === 'unauthorized') {
                this.eventSession = null;
            }

            if (result.status !== 'ok') {
                throw new Error(
                    'El evento no se registró.'
                );
            }

        } catch {
            if (generation === this.generation) {
                Utils.showToast(
                    'No se confirmó el registro de la estadística.',
                    'info'
                );
            }
        }
    }
};
