{{/*
NetworkPolicy: the incoming traffic the app serves, from
`.Values.networkPolicy.ingress`. It varies by workload topology (single-pod vs
api+web vs webhook+processor), so it's supplied per-app.

Ingress only. The eks-agent-platform operator writes every outgoing rule of a
tenant namespace from the Platform CR, and NetworkPolicies are additive, so an
egress rule here could only widen what the operator opened: past the
ModelGateway's guardrail and budget, or to another team's data. The cluster
therefore refuses a tenant NetworkPolicy that names Egress, an empty list
included (the `restrict-tenant-network-policies` admission rule in
nanohype/eks-gitops), and this template has no way to write one.

Usage (consumer templates/networkpolicy.yaml):
  {{ include "tenant-chart-base.networkpolicy" . }}
*/}}
{{- define "tenant-chart-base.networkpolicy" -}}
{{- if .Values.networkPolicy.enabled }}
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: {{ include "tenant-chart-base.fullname" . }}
  labels:
    {{- include "tenant-chart-base.labels" . | nindent 4 }}
spec:
  podSelector:
    matchLabels:
      {{- include "tenant-chart-base.selectorLabels" . | nindent 6 }}
  policyTypes:
    - Ingress
  ingress:
    {{- toYaml .Values.networkPolicy.ingress | nindent 4 }}
{{- end }}
{{- end -}}
