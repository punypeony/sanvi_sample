import { Component } from 'react';
import ModelInspector from '../three/ModelInspector';

class StageBoundary extends Component {
  state = { failed: false, attempt: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  retry = () => this.setState((state) => ({ failed: false, attempt: state.attempt + 1 }));

  render() {
    if (this.state.failed) {
      return <div className="stage-static-fallback" role="status"><span>3D preview unavailable</span><button type="button" onClick={this.retry}>Retry</button></div>;
    }
    return <ModelInspector key={this.state.attempt} colorId={this.props.colorId} />;
  }
}

// The only module the main bundle lazy-loads for the 3D stage. Importing it
// pulls in the model, and HeadphoneModel preloads the glb at that moment.
export default function Stage({ colorId }) {
  return <StageBoundary colorId={colorId} />;
}
