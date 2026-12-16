{{- if hasKey .Node.Data "installerAnnotation" }}
apiVersion: v1alpha1
kind: KubeNodeConfig
annotations:
  installerImage: factory.talos.dev/metal-installer/{{ .SchematicID }}:{{ .TalosVersion }}
{{- end }}
