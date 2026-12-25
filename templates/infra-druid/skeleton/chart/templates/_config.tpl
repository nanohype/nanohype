{{/* vim: set filetype=mustache: */}}

{{/*
common.runtime.properties: what every Druid process reads, task pods included.
*/}}
{{- define "__PROJECT_NAME__.commonProperties" -}}
# --- Finding each other ---
# Through the Kubernetes API, not through ZooKeeper: every process writes its
# address onto its own pod and lists the pods of the others.
druid.zk.service.enabled=false
druid.discovery.type=k8s
druid.discovery.k8s.clusterIdentifier={{ include "__PROJECT_NAME__.fullname" . }}

# --- Extensions ---
{{- $extensions := list "druid-kubernetes-extensions" "druid-kubernetes-overlord-extensions" "postgresql-metadata-storage" "druid-s3-extensions" "druid-basic-security" }}
{{- if .Values.tls.enabled }}{{ $extensions = append $extensions "simple-client-sslcontext" }}{{ end }}
{{- if .Values.metrics.enabled }}{{ $extensions = append $extensions "prometheus-emitter" }}{{ end }}
druid.extensions.loadList={{ concat $extensions .Values.extensions | uniq | toJson }}

# --- Metadata: PostgreSQL ---
druid.metadata.storage.type=postgresql
druid.metadata.storage.connector.connectURI=${env:DRUID_METADATA_URI}
druid.metadata.storage.connector.user=${env:DRUID_METADATA_USERNAME}
druid.metadata.storage.connector.password=${env:DRUID_METADATA_PASSWORD}

# --- Data and task logs: S3 ---
druid.storage.type=s3
druid.storage.bucket={{ required "deepStorage.bucket is required: the S3 bucket that holds the data" .Values.deepStorage.bucket }}
druid.storage.baseKey=druid/segments
druid.storage.disableAcl=true
druid.indexer.logs.type=s3
druid.indexer.logs.s3Bucket={{ required "deepStorage.indexLogsBucket is required: the S3 bucket for the logs of ingestion tasks" .Values.deepStorage.indexLogsBucket }}
druid.indexer.logs.s3Prefix=druid/indexing-logs
druid.indexer.logs.disableAcl=true
# Tasks run in pods of their own, so the parts of a larger one hand their
# intermediate files over through S3.
druid.processing.intermediaryData.storage.type=deepstore

# --- Who may call it ---
# Users and their rights live in the metadata database. These two are created
# with the first start: "admin" for people, "druid_system" for the processes
# among themselves.
druid.auth.authenticatorChain=["basic"]
druid.auth.authenticator.basic.type=basic
druid.auth.authenticator.basic.initialAdminPassword=${env:DRUID_ADMIN_PASSWORD}
druid.auth.authenticator.basic.initialInternalClientPassword=${env:DRUID_SYSTEM_PASSWORD}
druid.auth.authenticator.basic.credentialsValidator.type=metadata
druid.auth.authenticator.basic.skipOnFailure=false
druid.auth.authenticator.basic.authorizerName=basic
druid.auth.authorizers=["basic"]
druid.auth.authorizer.basic.type=basic
druid.escalator.type=basic
druid.escalator.internalClientUsername=druid_system
druid.escalator.internalClientPassword=${env:DRUID_SYSTEM_PASSWORD}
druid.escalator.authorizerName=basic
{{- if .Values.tls.enabled }}

# --- TLS ---
druid.enablePlaintextPort=false
druid.enableTlsPort=true
druid.server.https.keyStoreType=pkcs12
druid.server.https.keyStorePath=/opt/druid/tls/keystore.p12
druid.server.https.keyStorePassword=${env:DRUID_KEYSTORE_PASSWORD}
# Pick up the certificate cert-manager renews without a restart.
druid.server.https.reloadSslContext=true
druid.client.https.trustStoreType=pkcs12
druid.client.https.trustStorePath=/opt/druid/tls/truststore.p12
druid.client.https.trustStorePassword=${env:DRUID_KEYSTORE_PASSWORD}
# A process trusts what this release's own authority signed and nothing else.
# It does not compare names, because the overlord calls a task pod, and the
# kubelet every pod, by an IP address no certificate can list in advance.
druid.client.https.validateHostnames=false
druid.server.http.enforceStrictSNIHostChecking=false
{{- end }}
{{- if .Values.metrics.enabled }}

# --- Metrics ---
druid.emitter=prometheus
druid.emitter.prometheus.strategy=exporter
druid.emitter.prometheus.port=9000
druid.emitter.prometheus.addHostAsLabel=true
druid.emitter.prometheus.addServiceAsLabel=true
druid.monitoring.monitors=["org.apache.druid.java.util.metrics.JvmMonitor","org.apache.druid.server.metrics.ServiceStatusMonitor"]
{{- end }}
{{- with .Values.commonRuntime }}

# --- commonRuntime from values.yaml ---
{{ . | trim }}
{{- end }}
{{- end }}

{{/*
log4j2.xml. The image's own writes to files; a container's log is its output.
DRUID_LOG_LEVEL, set through extraEnv, replaces every "info" in it.
*/}}
{{- define "__PROJECT_NAME__.log4j" -}}
<?xml version="1.0" encoding="UTF-8"?>
<Configuration status="WARN">
  <Appenders>
    <Console name="Console" target="SYSTEM_OUT">
      <PatternLayout pattern="%d{ISO8601} %p [%t] %c - %m%n"/>
    </Console>
  </Appenders>
  <Loggers>
    <Root level="info">
      <AppenderRef ref="Console"/>
    </Root>
    <!-- One line per class at every start. -->
    <Logger name="com.sun.jersey.guice" level="warn"/>
  </Loggers>
</Configuration>
{{- end }}

{{/*
runtime.properties of one service: (list "broker" .)
*/}}
{{- define "__PROJECT_NAME__.componentProperties" -}}
{{- $component := index . 0 -}}
{{- $ctx := index . 1 -}}
{{- $values := index $ctx.Values $component -}}
druid.service=druid/{{ $component }}
druid.{{ ternary "tlsPort" "plaintextPort" $ctx.Values.tls.enabled }}={{ $values.port }}
{{- if eq $component "router" }}
# Serves the web console and passes its calls on to coordinator and overlord.
druid.router.managementProxy.enabled=true
{{- else if eq $component "overlord" }}
# Every ingestion task gets a pod of its own, built from the template that
# tasks.yaml mounts here.
druid.indexer.runner.type=k8s
druid.indexer.runner.namespace=${env:POD_NAMESPACE}
druid.indexer.runner.k8s.adapter.type=customTemplateAdapter
druid.indexer.runner.k8s.podTemplate.base=/opt/druid/task/pod-template.yaml
druid.indexer.task.encapsulatedTask=true
druid.indexer.storage.type=metadata
{{- else if eq $component "historical" }}
druid.server.maxSize={{ $values.storage.segments }}
druid.segmentCache.locations=[{"path":"/var/druid/segment-cache","maxSize":"{{ $values.storage.segments }}"}]
{{- end }}
{{- if has $component (list "broker" "historical") }}
druid.processing.tmpDir=/var/druid/processing
{{- end }}
{{ $values.runtime | trim }}
{{- end }}

{{/*
jvm.config: the options every process shares, then its own.
*/}}
{{- define "__PROJECT_NAME__.jvm" -}}
-server
-XX:+ExitOnOutOfMemoryError
-Duser.timezone=UTC
-Dfile.encoding=UTF-8
-Djava.io.tmpdir=/var/druid
-Djava.util.logging.manager=org.apache.logging.log4j.jul.LogManager
{{ . | trim }}
{{- end }}
