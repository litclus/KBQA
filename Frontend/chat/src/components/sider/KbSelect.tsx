import { useEffect } from 'react'
import { Select } from '../base/Select.js'
import { useKb } from '../../services/kb.js'
import { syncKbSessions } from '../../services/chat/store.js'
import styles from './KbSelect.module.css'

export const KbSelect = () => {
  const kbs = useKb((state) => state.kbs)
  const selectedId = useKb((state) => state.selectedId)
  const load = useKb((state) => state.load)
  const select = useKb((state) => state.select)

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (selectedId) void syncKbSessions(selectedId)
  }, [selectedId])

  return (
    <div className={styles.wrap}>
      <span className={styles.label}>知识库</span>
      <Select
        value={selectedId ?? ''}
        options={kbs.map((kb) => ({ value: kb.id, label: kb.name }))}
        onChange={select}
        placeholder="暂无可用知识库"
        ariaLabel="知识库"
        disabled={!kbs.length}
        className={styles.select}
      />
    </div>
  )
}
