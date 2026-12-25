{{/* vim: set filetype=mustache: */}}

{{/*
Expand the name of the chart.
*/}}
{{- define "__PROJECT_NAME__.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
A fully qualified app name, short enough for the longest name built from it,
<fullname>-coordinator-0, to be a DNS label.
*/}}
{{- define "__PROJECT_NAME__.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 49 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 49 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 49 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Common labels.
*/}}
{{- define "__PROJECT_NAME__.labels" -}}
helm.sh/chart: {{ include "__PROJECT_NAME__.name" . }}-{{ .Chart.Version | replace "+" "_" }}
{{ include "__PROJECT_NAME__.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels.
*/}}
{{- define "__PROJECT_NAME__.selectorLabels" -}}
app.kubernetes.io/name: {{ include "__PROJECT_NAME__.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
The name of one of the five services: (list "broker" .)
*/}}
{{- define "__PROJECT_NAME__.componentName" -}}
{{- printf "%s-%s" (include "__PROJECT_NAME__.fullname" (index . 1)) (index . 0) }}
{{- end }}

{{/*
Labels of one service.
*/}}
{{- define "__PROJECT_NAME__.componentLabels" -}}
{{ include "__PROJECT_NAME__.labels" (index . 1) }}
app.kubernetes.io/component: {{ index . 0 }}
{{- end }}

{{/*
Selector labels of one service.
*/}}
{{- define "__PROJECT_NAME__.componentSelectorLabels" -}}
{{ include "__PROJECT_NAME__.selectorLabels" (index . 1) }}
app.kubernetes.io/component: {{ index . 0 }}
{{- end }}

{{/*
The ServiceAccount a service runs under. rbac.yaml says what each may do.
*/}}
{{- define "__PROJECT_NAME__.serviceAccountName" -}}
{{- if has (index . 0) (list "coordinator" "overlord") -}}
{{ include "__PROJECT_NAME__.componentName" . }}
{{- else -}}
{{ include "__PROJECT_NAME__.fullname" (index . 1) }}
{{- end -}}
{{- end }}

{{/*
Where the image's start script looks for the settings of a service. A task pod
starts through /peon.sh, which reads the overlord's directory.
*/}}
{{- define "__PROJECT_NAME__.confDir" -}}
{{- $dirs := dict "router" "query/router" "broker" "query/broker" "historical" "data/historical" -}}
/opt/druid/conf/druid/cluster/{{ index $dirs . | default "master/coordinator-overlord" }}
{{- end }}

{{/*
Annotations every Druid pod carries.
*/}}
{{- define "__PROJECT_NAME__.scrapeAnnotations" -}}
{{- if .Values.metrics.enabled -}}
prometheus.io/scrape: "true"
prometheus.io/port: "9000"
{{- end }}
{{- end }}

{{/*
What every Druid pod has in common besides its container.
*/}}
{{- define "__PROJECT_NAME__.podSpec" -}}
securityContext:
  {{- toYaml .Values.securityContext | nindent 2 }}
{{- with .Values.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}

{{/*
What every Druid container has in common. The start script copies the
configuration to /tmp, so the image itself can stay read-only.
*/}}
{{- define "__PROJECT_NAME__.container" -}}
image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
imagePullPolicy: {{ .Values.image.pullPolicy }}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop:
      - ALL
env:
  - name: POD_NAME
    valueFrom:
      fieldRef:
        fieldPath: metadata.name
  - name: POD_NAMESPACE
    valueFrom:
      fieldRef:
        fieldPath: metadata.namespace
  - name: POD_IP
    valueFrom:
      fieldRef:
        fieldPath: status.podIP
  # The start script would create these below the read-only /opt/druid.
  - name: DRUID_DIRS_TO_CREATE
    value: ""
  - name: DRUID_METADATA_USERNAME
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.metadata }}
        key: username
  - name: DRUID_METADATA_PASSWORD
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.metadata }}
        key: password
  - name: DRUID_METADATA_URI
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.metadata }}
        key: uri
  - name: DRUID_ADMIN_PASSWORD
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.admin }}
        key: password
  - name: DRUID_SYSTEM_PASSWORD
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.system }}
        key: password
  {{- if .Values.tls.enabled }}
  - name: DRUID_KEYSTORE_PASSWORD
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.keystore }}
        key: password
  {{- end }}
  {{- with .Values.extraEnv }}
  {{- toYaml . | nindent 2 }}
  {{- end }}
{{- end }}

{{/*
Volumes of every Druid pod, and where its container mounts them. The first
argument is the ConfigMap with the pod's own settings, the second the
directory they belong in.
*/}}
{{- define "__PROJECT_NAME__.volumes" -}}
{{- $ctx := index . 1 -}}
- name: common-conf
  configMap:
    name: {{ include "__PROJECT_NAME__.fullname" $ctx }}-common
- name: conf
  configMap:
    name: {{ index . 0 }}
- name: scratch
  emptyDir: {}
- name: tmp
  emptyDir: {}
{{- if $ctx.Values.tls.enabled }}
- name: tls
  secret:
    secretName: {{ include "__PROJECT_NAME__.fullname" $ctx }}-tls
{{- end }}
{{- end }}

{{- define "__PROJECT_NAME__.volumeMounts" -}}
{{- $ctx := index . 1 -}}
- name: common-conf
  mountPath: /opt/druid/conf/druid/cluster/_common
  readOnly: true
- name: conf
  mountPath: {{ index . 0 }}
  readOnly: true
- name: scratch
  mountPath: /var/druid
- name: tmp
  mountPath: /tmp
{{- if $ctx.Values.tls.enabled }}
- name: tls
  mountPath: /opt/druid/tls
  readOnly: true
{{- end }}
{{- end }}
